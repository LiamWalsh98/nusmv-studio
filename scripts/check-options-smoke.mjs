import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

delete process.env.ELECTRON_RUN_AS_NODE;
const [executable, guidance, queue, ...orderedModels] = process.argv.slice(2);
const profile = await mkdtemp(path.join(tmpdir(), 'nusmv-check-options-'));
const model = path.join(profile, 'two.smv');
await writeFile(
  model,
  'MODULE main\nVAR x : boolean;\nSPEC AG (x | !x)\nSPEC AG x\n',
);
let app;
try {
  app = await _electron.launch({
    executablePath: executable || electron,
    env: {...process.env, HOME: profile, USERPROFILE: profile},
    args: ['--user-data-dir=' + profile, ...(executable ? [] : ['.']), model],
  });
  const page = await app.firstWindow();
  const status = page.locator('#status-check');
  async function open(file) {
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
    await page.getByRole('button', { name: 'Open model', exact: true }).click();
    await page.waitForFunction(
      (file) => document.querySelector('.document-tab.is-current .tab-filename')?.textContent === file,
      path.basename(file),
    );
  }
  async function check(index, orderName) {
    await page.locator('#check-options').click();
    await page.locator('#check-property').selectOption(String(index));
    if (orderName) {
      assert.equal(await page.locator('#order-name').textContent(), orderName);
      assert.equal(await page.locator('#check-order').isChecked(), true);
    }
    await page.locator('#check-seconds').selectOption('10');
    await page.locator('#check-memory').selectOption('512');
    if (await page.locator('#check-cone').isEnabled()) await page.locator('#check-cone').check();
    await page.getByRole('button', { name: 'Run check', exact: true }).click();
  }
  await page.waitForFunction(
    () => document.querySelector('.document-tab.is-current .tab-filename')?.textContent === 'two.smv',
  );
  await check(1);
  await page.waitForFunction(
    () => document.querySelector('#spec-count').textContent === '1',
  );
  assert.match(await status.innerText(), /1 of 1 specifications fail/);
  assert.equal(await page.locator('.formula').count(), 1);
  if (guidance) {
    await open(guidance);
    await check(4);
    await page.waitForFunction(() =>
      document
        .querySelector('#status-check')
        .textContent.includes('specification holds'),
    );
    console.log('Guidance property #4:', await status.innerText());
  }
  if (queue) {
    await open(queue);
    await check(0);
    await page.waitForFunction(
      () =>
        /Check incomplete|specification holds|specifications fail/.test(
          document.querySelector('#status-check').textContent,
        ),
      null,
      { timeout: 17000 },
    );
    console.log(
      'Queue:',
      await status.innerText(),
      await page
        .locator('#view-properties')
        .innerText()
        .then((text) => text.slice(0, 165)),
    );
    await page.locator('#run').click();
    await page.waitForFunction(
      () => document.querySelector('#run-label').textContent === 'Stop',
    );
    await page.locator('#run').click();
    assert.match(await status.innerText(), /Check stopped/);
    await page.waitForFunction(
      () =>
        document.querySelector('#graph-spinner').hidden &&
        !document.querySelector('#graph-message').hidden,
      null,
      { timeout: 35000 },
    );
  }
  for (const file of orderedModels) {
    await open(file);
    await check(0, path.basename(file, '.smv') + '.ord');
    await page.waitForFunction(
      () =>
        /Check incomplete|specification holds|specifications fail|computed/.test(
          document.querySelector('#status-check').textContent,
        ),
      null,
      { timeout: 20000 },
    );
    console.log(
      path.basename(file),
      await status.innerText(),
      await page
        .locator('.verdict')
        .first()
        .textContent({ timeout: 250 })
        .catch(() => ''),
    );
    if (path.basename(file) === 'pci4p.smv')
      assert.equal(await page.locator('.verdict').first().innerText(), '132');
  }
  console.log('Verified single-property checking in the packaged editor.');
} finally {
  if (app) await app.close();
  await rm(profile, { force: true, recursive: true });
}
