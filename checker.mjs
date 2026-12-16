import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { allowsConeReduction } from './check-options.mjs';
import { explainTransitions, traceFields } from './transitions.mjs';

// RSS is sampled, so a short-lived allocation can exceed the budget between reads.
async function residentKiB(pid) {
  if (process.platform === 'linux') {
    const status = await readFile('/proc/' + pid + '/status', 'utf8');
    return Number(status.match(/^VmRSS:\s*(\d+)/m)?.[1]);
  }
  const windows = process.platform === 'win32';
  return new Promise((resolve) => {
    execFile(
      windows ? 'tasklist.exe' : '/bin/ps',
      windows
        ? ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH']
        : ['-o', 'rss=', '-p', String(pid)],
      { timeout: 2000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(NaN);
        if (!windows) return resolve(Number(stdout.trim()));
        const memory = stdout.trim().match(/,"([^"]+)"$/)?.[1];
        resolve(memory ? Number(memory.replace(/[^0-9]/g, '')) : NaN);
      },
    );
  });
}

function execute(
  binary,
  cwd,
  commands,
  signal,
  timeout,
  options = [],
  memoryMiB = 512,
) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const args = ['-s', ...options, ...(commands ? ['-int'] : []), 'model.smv'];
    // Deep flattened expressions can exhaust the default macOS process stack during parsing.
    // Pass the executable and model arguments as positional parameters, including paths with spaces.
    const mac = process.platform === 'darwin';
    const command = mac ? '/bin/sh' : binary;
    const invocation = mac
      ? [
          '-c',
          'ulimit -S -s "$(ulimit -H -s)"; exec "$@"',
          'nusmv',
          binary,
          ...args,
        ]
      : args;
    const child = spawn(command, invocation, {
      cwd,
      windowsHide: true,
      stdio: 'pipe',
    });
    const chunks = [];
    // Keep structured command output intact even when NuSMV emits a warning
    // on stderr in the middle of a stdout row. Preserve check-log ordering.
    const errors = commands ? [] : chunks;
    const output = () => Buffer.concat(chunks).toString() +
      (errors !== chunks && errors.length ? '\n' + Buffer.concat(errors).toString() : '');
    let bytes = 0;
    let failure;
    function stop(reason) {
      failure ??= reason;
      child.kill('SIGKILL');
    }
    const abort = () => stop(new Error('Run cancelled.'));
    signal.addEventListener('abort', abort, { once: true });
    let measuring = false;
    const memoryTimer =
      memoryMiB && child.pid
        ? setInterval(async () => {
            if (measuring || failure) return;
            measuring = true;
            try {
              if ((await residentKiB(child.pid)) > memoryMiB * 1024)
                stop(
                  Object.assign(
                    new Error(
                      `NuSMV exceeded the ${memoryMiB} MiB memory budget.`,
                    ),
                    { code: 'MEMORY_LIMIT' },
                  ),
                );
            } catch {
              /* The process may have already exited. */
            } finally {
              measuring = false;
            }
          }, 750)
        : null;
    const timer = setTimeout(
      () =>
        stop(
          Object.assign(new Error('NuSMV exceeded the time limit.'), {
            code: 'PREVIEW_TIMEOUT',
          }),
        ),
      timeout,
    );
    function append(chunk, stream) {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024)
        stop(
          Object.assign(new Error('NuSMV output exceeded 2 MiB.'), {
            code: 'OUTPUT_LIMIT',
          }),
        );
      else stream.push(chunk);
    }
    child.stdout.on('data', chunk => append(chunk, chunks));
    child.stderr.on('data', chunk => append(chunk, errors));
    child.stdin.on('error', (err) => {
      if (err.code !== 'EPIPE') stop(err);
    });
    child.on('error', (err) => {
      failure = err;
    });
    child.on('close', (code, exitSignal) => {
      clearTimeout(timer);
      clearInterval(memoryTimer);
      signal.removeEventListener('abort', abort);
      if (failure) {
        if (budgetExceeded(failure))
          failure.output = output();
        reject(failure);
      } else if (exitSignal)
        reject(
          new Error(
            'NuSMV was stopped by the operating system (' + exitSignal + ').',
          ),
        );
      else resolve({ code, output: output() });
    });
    child.stdin.end(commands);
  });
}

export async function runModel(
  binary,
  text,
  graph = false,
  signal = new AbortController().signal,
  mode,
  orderFile = null,
) {
  if (!binary) throw new Error('Select or install NuSMV in Settings.');
  if (typeof text !== 'string' || Buffer.byteLength(text) > 16 * 1024 * 1024)
    throw new Error('Models must be text files smaller than 16 MiB.');
  const dir = await mkdtemp(path.join(tmpdir(), 'nusmv-studio-'));
  try {
    await writeFile(path.join(dir, 'model.smv'), text);
    if (!graph && mode === 'properties') {
      const result = await execute(binary, dir, undefined, signal, 8000, [
        '-lp',
      ]);
      if (result.code !== 0 || !result.output.includes('PROPERTY LIST'))
        throw new Error(diagnostic(result.output));
      return Array.from(
        result.output.matchAll(/^\s*(\d+)\s*:(.+)$/gm),
        ([, index, formula]) => ({
          index: Number(index),
          formula: formula.trim(),
        }),
      );
    }
    if (!graph) {
      const {
        seconds = 30,
        memoryMiB = 1024,
        property = null,
        cone = false,
      } = typeof mode === 'object' && mode ? mode : {};
      if (
        ![512, 1024, 2048, 4096].includes(memoryMiB) ||
        ![10, 30, 120, 600].includes(seconds) ||
        (property !== null &&
          (!Number.isSafeInteger(property) || property < 0)) ||
        typeof cone !== 'boolean'
      )
        throw new Error('Invalid verification options.');
      const flags = ['-dynamic', '-df'];
      if (orderFile) flags.push('-i', orderFile);
      if (cone && allowsConeReduction(text)) flags.push('-coi');
      if (property !== null) flags.push('-n', String(property));
      try {
        return await execute(
          binary,
          dir,
          undefined,
          signal,
          seconds * 1000,
          flags,
          memoryMiB,
        );
      } catch (error) {
        if (!budgetExceeded(error)) throw error;
        const reason =
          error.code === 'PREVIEW_TIMEOUT'
            ? `NuSMV reached the ${seconds}-second time limit.`
            : error.message;
        return { code: null, output: error.output || '', incomplete: reason };
      }
    }
    return await fullGraph(binary, dir, signal, text);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const graphTimeMs = 12_000;
const stateLimit = 512;
const transitionLimit = 4096;

async function fullGraph(binary, dir, signal, text) {
  const deadline = performance.now() + graphTimeMs;
  function query(commands, limit = graphTimeMs) {
    return execute(binary, dir, commands + '\nquit\n', signal, Math.max(1, Math.min(limit, deadline - performance.now())));
  }
  const explain = (graph, allowGuards = true) => explainTransitions(graph, { query, dir, signal, text: allowGuards ? text : '' });
  const empty = note => ({ nodes: [], edges: [], note });
  const compute = 'go\ncompute_reachable\n';
  try {
    // NuSMV cannot export a transition relation for a constant-only model.
    const summary = await query(compute + 'show_vars\nprint_reachable_states');
    const bits = Number(summary.output.match(/Number of bits: (\d+)/)?.[1]);
    if (!Number.isFinite(bits)) throw new Error(diagnostic(summary.output));
    if (!bits) return empty('This model has no encoded variables to visualize.');

    const states = Number(summary.output.match(/reachable states:\s*([\d.e+]+)/i)?.[1]);
    if (Number.isNaN(states)) throw new Error(diagnostic(summary.output));
    if (states > stateLimit)
      return empty(`The model has about ${states.toLocaleString('en-US')} reachable states. The full graph limit is ${stateLimit} states.`);

    if (!states) return empty('The model has no reachable initial state.');
    const counts = await query(compute + 'print_fair_transitions\nprint_fair_states');
    const fairStates = Number(counts.output.match(/fair states:\s*([\d.e+]+)/i)?.[1]);
    const transitions = Number(counts.output.match(/fair transitions:\s*([\d.e+]+)/i)?.[1]);
    if (Number.isNaN(transitions)) throw new Error(diagnostic(counts.output));
    if (transitions > transitionLimit)
      return empty(`The model has about ${transitions.toLocaleString('en-US')} fair transitions. The full graph limit is ${transitionLimit.toLocaleString('en-US')} transitions.`);

    // Fair transitions cover paths that can continue fairly forever. Ask
    // for one-step successors when some reachable states fall outside that set.
    const useFairExport = fairStates === states && transitions > 0;
    const inputs = Number(summary.output.match(/Number of Input Variables: (\d+)/)?.[1]);
    // DOT discards inputs. Use the tab-separated export when there are
    // choices, keeping the compact DOT export for wide, input-free models.
    const enumerate = format => query(compute +
      (useFairExport ? 'print_fair_transitions -v -f ' + format + '\n' : '') +
      `print_reachable_states -v\necho STUDIO_INITIAL\nset shown_states ${stateLimit}\npick_state -i -a\n0`);
    let format = inputs === 0 ? 'dot' : 'csv', result;
    try {
      result = await enumerate(format);
    } catch (error) {
      // CSV repeats both valuations on every row. Keep the graph when a
      // wide model fits only in DOT, without assuming any missing inputs.
      if (!useFairExport || format !== 'csv' || error.code !== 'OUTPUT_LIMIT') throw error;
      format = 'dot';
      result = await enumerate(format);
    }
    const { output, code } = result;
    const [reachableOutput, initialOutput] = output.split(/NuSMV > STUDIO_INITIAL[ \t]*\r?\n/);
    if (code !== 0 || !initialOutput?.includes('Chosen state is: 0'))
      throw new Error('NuSMV could not enumerate the initial states.');
    const model = reachableValuations(reachableOutput, states);
    const initial = stateChoices(initialOutput);
    if (!initial.length) throw new Error('NuSMV returned an empty list of initial states.');
    for (const choice of initial) model.find(choice.state).initial = true;
    if (!useFairExport) return await explain(await reachableGraph(query, dir, model, signal));
    if (format === 'csv') {
      const edges = fairChoices(reachableOutput, model, inputs, transitions);
      if (edges && new Set(edges.map(e => e.from)).size === states)
        return await explain({ nodes: model.nodes, edges });
      return await explain(await reachableGraph(query, dir, model, signal));
    }

    if (!output.includes('strict digraph')) throw new Error(diagnostic(output));
    const nodes = Array.from(
      output.matchAll(/<FONT COLOR="blue">(\d+):<\/FONT><\/TD><TD><FONT COLOR="black">(.*?)<\/FONT><\/TD><\/TR>$/gmi),
      ([, id, text]) => {
        const label = text || 'Empty state';
        return { ...model.byLabel.get(label), id, label };
      },
    );
    const ids = new Set(nodes.map(node => node.id));
    const edges = new Map();
    let count = 0;
    for (const [, from, to] of output.matchAll(/^\s*(\d+) -> (\d+)\s*$/gm)) {
      if (!ids.has(from) || !ids.has(to)) throw new Error('NuSMV returned an incomplete state graph.');
      count++;
      edges.set(from + ':' + to, { from, to, inputs: [] });
    }
    if (count !== transitions) throw new Error('NuSMV returned an incomplete state graph.');
    if (nodes.length !== states || nodes.some(n => !model.byLabel.has(n.label)) ||
        new Set([...edges.values()].map(e => e.from)).size !== states)
      return await explain(await reachableGraph(query, dir, model, signal));
    return await explain({ nodes, edges: [...edges.values()] }, inputs === 0);
  } catch (error) {
    if (!budgetExceeded(error)) throw error;
    return empty(error.code === 'PREVIEW_TIMEOUT'
      ? `The full graph exceeded the ${graphTimeMs / 1000}-second time limit.`
      : `The full graph could not be drawn. ${error.message}`);
  }
}

function fairChoices(output, model, inputCount, transitionCount) {
  const rows = output.split(/\r?\n/);
  const start = rows.findIndex(line => line.endsWith('\tCurrID\tNextID'));
  if (start < 0) return null;
  const columns = rows[start].split('\t').slice(0, -2).map(field => field.slice(1, -1));
  const fields = model.nodes[0].values.map(([name]) => name);
  const inputs = columns.filter(name => !fields.includes(name) && !name.startsWith('next('));
  if (inputs.length !== inputCount || fields.some(name => !columns.includes(name) || !columns.includes('next(' + name + ')')))
    return null;
  const edges = [];
  for (const row of rows.slice(start + 1, start + 1 + transitionCount)) {
    const cells = row.split('\t');
    if (cells.length !== columns.length + 2) return null;
    const values = new Map(columns.map((name, i) => [name, cells[i].slice(1, -1)]));
    const from = model.lookup(values);
    const to = model.lookup(fields.map(name => [name, values.get('next(' + name + ')')]));
    if (!from || !to) return null;
    edges.push({ from: from.id, to: to.id, inputs: inputs.map(name => [name, values.get(name)]) });
  }
  return edges.length === transitionCount ? edges : null;
}

// Both interactive choice lists and the reachable-state printer indent state
// assignments by two spaces. Inputs belonging to a choice are nested deeper.
function stateAssignments(block) {
  return Array.from(block.matchAll(/^  (\S.*?) = (.+)\r?$/gm), ([, name, value]) => [name, value.trimEnd()]);
}

function stateChoices(output) {
  return output.split(/^  =+ State =+\s*$/gm).slice(1).map(block => ({
    state: stateAssignments(block),
    inputs: block.split(/^    \d+\) -+\s*$/gm).slice(1).map(choice =>
      Array.from(choice.matchAll(/^    (\S.*?) = (.+)\r?$/gm), ([, name, value]) => [name, value.trimEnd()])),
  }));
}

function valuesLabel(values) {
  return values.map(([name, value]) => name + ' = ' + value).join(', ') || 'Empty state';
}

function reachableValuations(output, count) {
  const nodes = output.split(/^  -+ State\s+\d+ -+\s*$/gm).slice(1).map((block, index) => {
    const values = stateAssignments(block);
    return { id: String(index + 1), values, label: valuesLabel(values), initial: false, terminal: false };
  });
  const byLabel = new Map(nodes.map(node => [node.label, node]));
  if (!nodes.length || nodes.length !== count || byLabel.size !== count)
    throw new Error('NuSMV returned an incomplete list of reachable states.');

  // Simulations can include DEFINEs and scalar constants, in a different
  // order. Identify a state by exactly the variables in the reachable set.
  const fields = nodes[0].values.map(([name]) => name);
  function key(values) {
    const assignments = new Map(values);
    return JSON.stringify(fields.map(name => assignments.get(name)));
  }
  const byKey = new Map(nodes.map(node => [key(node.values), node]));
  const lookup = values => byKey.get(key(values));
  function find(values) {
    const state = lookup(values);
    if (!state) throw new Error('NuSMV returned an unknown state valuation.');
    return state;
  }
  return { nodes, byLabel, find, lookup };
}

async function reachableGraph(query, dir, model, signal) {
  const { nodes } = model;
  // A singleton trace lets goto_state select any reachable valuation without
  // assuming it is initial, including frozen variables and deadlocked states.
  const commands = ['go', `set shown_states ${transitionLimit + 1}`];
  for (const { id, values } of nodes) {
    signal.throwIfAborted();
    const fields = traceFields(values);
    const file = 'state-' + id + '.xml';
    await writeFile(path.join(dir, file),
      `<counter-example type="1" id="1" desc="State"><node><state id="1">${fields}</state></node><loops/></counter-example>`);
    commands.push('read_trace ' + file);
  }
  for (const { id } of nodes) commands.push('echo STUDIO_SUCCESSORS_' + id, 'goto_state ' + id + '.1', 'simulate -i -a -k 1', '0');
  const result = await query(commands.join('\n'));
  const edges = [];
  const blocks = result.output.split(/NuSMV > STUDIO_SUCCESSORS_(\d+)[ \t]*\r?\n/);
  let choices = 0;
  let deadEnds = 0;
  for (const node of nodes) {
    const i = Number(node.id) * 2;
    const block = blocks[i] ?? '';
    if (blocks[i - 1] !== node.id || !block.includes('Simulation Starting From State') ||
        !block.includes('The current state for new trace is:'))
      throw new Error('NuSMV could not inspect successors for every reachable state.');
    const successors = stateChoices(block);
    node.terminal = successors.length === 0;
    if (node.terminal) deadEnds++;
    else if (!/Chosen state is: 0/.test(block)) throw new Error('NuSMV returned an incomplete successor list.');
    choices += Array.from(block.matchAll(/^ +\d+\) -+/gm)).length;
    if (choices > transitionLimit)
      return { nodes: [], edges: [], note: `The model exceeds the full graph limit of ${transitionLimit.toLocaleString('en-US')} transitions.` };
    for (const { state, inputs } of successors) {
      const next = model.find(state);
      for (const choice of inputs.length ? inputs : [[]])
        edges.push({ from: node.id, to: next.id, inputs: choice });
    }
  }
  // NuSMV sends this confirmation to stderr and its state lists to stdout.
  // Check the total independently of the order in which the pipes flushed.
  if (result.code !== 0 || deadEnds !== (result.output.match(/No future state exists: trace not built\./g) ?? []).length)
    throw new Error('NuSMV could not confirm which reachable states are dead ends.');
  return { nodes, edges };
}

function diagnostic(output) {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.replaceAll('NuSMV >', '').trim());
  return (
    lines.find((line) =>
      /syntax error|line \d+|undefined|cannot|error:/i.test(line),
    ) || 'NuSMV could not build this graph. Run the model checker for details.'
  );
}

function budgetExceeded(error) {
  return ['PREVIEW_TIMEOUT', 'OUTPUT_LIMIT', 'MEMORY_LIMIT'].includes(
    error.code,
  );
}
