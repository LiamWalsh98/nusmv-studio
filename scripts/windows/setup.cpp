// A presentation layer for electron-builder's NSIS pages. Keep the system
// caption, keyboard navigation, and real Install, Cancel and Finish buttons.
#define UNICODE
#define _UNICODE
#define NOMINMAX
#include <windows.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <gdiplus.h>
#include <algorithm>
#include <string>

namespace {
using namespace Gdiplus;
enum class Phase { downloaded, installing, installed };
struct Palette { Color paper, bar, plot, ink, soft, gold, border, onGold, button; };
constexpr int width = 660, height = 404;
constexpr UINT layoutMessage = WM_APP + 87;
HWND wizard, panel, nextButton, cancelButton, progress;
ULONG_PTR graphicsToken;
float scale;
Phase phase;
int percent;
std::wstring destination, version;
Palette colors;

int px(int v) { return MulDiv(v, GetDpiForWindow(wizard), 96); }
void theme() {
    DWORD light = 1, bytes = sizeof(light);
    RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &light, &bytes);
    HIGHCONTRAST contrast{sizeof(contrast), 0, nullptr};
    SystemParametersInfo(SPI_GETHIGHCONTRAST, sizeof(contrast), &contrast, 0);
    if (contrast.dwFlags & HCF_HIGHCONTRASTON) {
        auto systemColor = [](int key) { Color c; c.SetFromCOLORREF(GetSysColor(key)); return c; };
        const Color paper = systemColor(COLOR_WINDOW), ink = systemColor(COLOR_WINDOWTEXT);
        colors = {paper, paper, paper, ink, ink, systemColor(COLOR_HIGHLIGHT), ink,
            systemColor(COLOR_HIGHLIGHTTEXT), paper};
    } else if (light) {
        colors = {0xfffff5de, 0xffeee0bd, 0xfff6e9cb, 0xff463017, 0xff735e42,
            0xff805600, 0xffcab997, 0xfffff8e9, 0xfffff8e8};
    } else {
        colors = {0xff19150e, 0xff251d12, 0xff1d170e, 0xfff6ddac, 0xffc6ad82,
            0xffffb642, 0xff58482f, 0xff251d12, 0xff302719};
    }
    BOOL dark = !light;
    DwmSetWindowAttribute(wizard, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &dark, sizeof(dark));
    InvalidateRect(panel, nullptr, FALSE);
    InvalidateRect(nextButton, nullptr, FALSE);
    InvalidateRect(cancelButton, nullptr, FALSE);
}

void label(Graphics& g, const WCHAR* text, Color color, int size, float x, float y, float w, float h,
           bool bold = false, StringAlignment align = StringAlignmentNear) {
    Font font(L"Segoe UI", static_cast<REAL>(size), bold ? FontStyleBold : FontStyleRegular, UnitPixel);
    StringFormat format;
    format.SetAlignment(align);
    format.SetLineAlignment(StringAlignmentCenter);
    format.SetFormatFlags(StringFormatFlagsNoWrap);
    format.SetTrimming(StringTrimmingEllipsisPath);
    SolidBrush brush(color);
    g.DrawString(text, -1, &font, RectF(x, y, w, h), &format, &brush);
}

Color tinted(const Color& c, BYTE alpha) { return Color(alpha, c.GetR(), c.GetG(), c.GetB()); }

void diagram(Graphics& g) {
    const int stage = static_cast<int>(phase);
    const auto& c = colors;
    SolidBrush paper(c.paper), gold(c.gold), plot(c.plot);
    g.FillRectangle(&plot, 0, 94, width, 180);
    Pen line(tinted(c.gold, 19));
    for (int y = 96; y < 274; y += 4) g.DrawLine(&line, 0, y, width, y);
    constexpr int centers[] = {125, 330, 535};
    const WCHAR* titles[] = {L"Downloaded", L"Installing", L"Installed"};
    g.TranslateTransform(0, 169);
    g.FillEllipse(&gold, 32, -5, 10, 10);
    for (int i = 0; i < 3; ++i) {
        const int r = centers[i], tip = r - (i == 2 ? 39 : 33);
        const Color tone = i <= stage ? c.gold : c.soft;
        Pen link(i <= stage ? c.gold : c.border, 2);
        g.DrawLine(&link, i ? centers[i-1] + 32 : 37, 0, tip, 0);
        Point arrow[] = {{tip-10, -5}, {tip, 0}, {tip-10, 5}};
        if (i) g.DrawLines(&link, arrow, 3);
        else g.FillPolygon(&gold, arrow, 3);
        g.TranslateTransform(static_cast<REAL>(r), 0);
        Pen ring(tone, 2);
        if (i == stage) {
            for (int halo = 45; halo > 31; --halo) {
                SolidBrush glow(tinted(c.gold, static_cast<BYTE>(46-halo)));
                g.FillEllipse(&glow, -halo, -halo, 2*halo, 2*halo);
            }
        }
        if (i == 2) g.DrawEllipse(&ring, -37, -37, 74, 74);
        g.FillEllipse(i == stage ? &gold : &paper, -31, -31, 62, 62);
        g.DrawEllipse(&ring, -31, -31, 62, 62);
        Pen glyph(i == stage ? c.onGold : tone, 2);
        glyph.SetLineJoin(LineJoinRound);
        glyph.SetLineCap(LineCapRound, LineCapRound, DashCapRound);
        if (i == 0) {
            Point box[] = {{-12, 10}, {-12, -6}, {-6, -12}, {6, -12}, {12, -6}, {12, 10}, {-12, 10}};
            g.DrawLines(&glyph, box, 7);
            g.DrawLine(&glyph, -12, -6, 12, -6);
            g.DrawLine(&glyph, -3, 1, 3, 1);
        } else if (i == 1) {
            Point arrowHead[] = {{-7, -2}, {0, 5}, {7, -2}};
            Point tray[] = {{-12, 4}, {-12, 11}, {12, 11}, {12, 4}};
            g.DrawLine(&glyph, 0, -13, 0, 5);
            g.DrawLines(&glyph, arrowHead, 3);
            g.DrawLines(&glyph, tray, 4);
        } else {
            Point check[] = {{-11, 0}, {-4, 7}, {11, -8}};
            g.DrawLines(&glyph, check, 3);
        }
        label(g, titles[i], tone, 15, -98, 47, 196, 26, i == stage, StringAlignmentCenter);
        g.TranslateTransform(static_cast<REAL>(-r), 0);
    }
    g.TranslateTransform(0, -169);
}

void drawPage(Graphics& g) {
    const auto& c = colors;
    g.Clear(c.paper);
    SolidBrush bar(c.bar), track(c.border), fill(c.gold);
    g.FillRectangle(&bar, 0, 340, width, 64);
    const auto title = phase == Phase::downloaded ? L"Install NuSMV Studio" :
        phase == Phase::installing ? L"Installing NuSMV Studio" : L"NuSMV Studio is installed";
    label(g, title, c.ink, 23, 25, 15, 610, 36, true);
    label(g, destination.c_str(), c.soft, 14, 25, 49, 610, 26);
    diagram(g);
    for (int y : {94, 274, 340}) g.FillRectangle(&track, 0, y, width, 1);
    label(g, phase == Phase::installed ? L"Installation complete" : L"Installation progress",
        c.ink, 14, 25, 289, 152, 36);
    g.FillRectangle(&track, 182, 305, 394, 4);
    g.FillRectangle(&fill, 182, 305, 394 * percent / 100, 4);
    const auto amount = std::to_wstring(percent) + L"%";
    label(g, amount.c_str(), c.gold, 14, 579, 289, 55, 36, true, StringAlignmentFar);
    label(g, version.c_str(), c.soft, 13, 25, 340, 250, 64);
}

void drawButton(Graphics& g, HWND button) {
    const auto& c = colors;
    g.Clear(c.bar);
    const bool primary = button == nextButton, enabled = IsWindowEnabled(button);
    RECT bounds;
    GetWindowRect(button, &bounds);
    POINT cursor;
    GetCursorPos(&cursor);
    const bool hover = enabled && PtInRect(&bounds, cursor);
    const bool pressed = (SendMessage(button, BM_GETSTATE, 0, 0) & BST_PUSHED) != 0;
    GraphicsPath outline;
    outline.AddArc(2, 2, 10, 10, 180, 90);
    outline.AddArc(88, 2, 10, 10, 270, 90);
    outline.AddArc(88, 26, 10, 10, 0, 90);
    outline.AddArc(2, 26, 10, 10, 90, 90);
    outline.CloseFigure();
    SolidBrush face(primary && enabled ? c.gold : c.button);
    Pen border(primary && enabled || hover ? c.gold : c.border);
    g.FillPath(&face, &outline);
    g.DrawPath(&border, &outline);
    if (hover) {
        SolidBrush shade(tinted(c.ink, pressed ? 50 : 20));
        g.FillPath(&shade, &outline);
    }
    WCHAR text[64] = {};
    GetWindowText(button, text, 64);
    label(g, text, !enabled ? c.soft : primary ? c.onGold : c.ink, 14, 0, pressed ? 1.f : 0.f,
        100, 38, true, StringAlignmentCenter);
    if (enabled && GetFocus() == button && !(SendMessage(button, WM_QUERYUISTATE, 0, 0) & UISF_HIDEFOCUS)) {
        Pen focus(primary ? c.onGold : c.gold);
        g.DrawRectangle(&focus, 5, 5, 90, 28);
    }
}

void layout() {
    // nsDialogs and MUI can reveal their page *after* the SHOW callback.
    // Keep controls alive for progress queries, out of the artwork's bounds.
    for (HWND child = GetWindow(wizard, GW_CHILD); child; child = GetWindow(child, GW_HWNDNEXT)) {
        if (child == panel || child == nextButton || child == cancelButton) continue;
        SetWindowPos(child, nullptr, px(width + 16), 0, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        ShowWindow(child, SW_HIDE);
    }
    SetWindowPos(panel, HWND_TOP, 0, 0, px(width), px(height), SWP_SHOWWINDOW | SWP_NOACTIVATE);
    for (HWND button : {cancelButton, nextButton}) {
        const bool primary = button == nextButton;
        SetWindowText(button, primary ? phase == Phase::installed ? L"Finish" : L"Install" : L"Cancel");
        SetWindowPos(button, HWND_TOP, px(primary ? 538 : 429), px(353), px(100), px(38),
                     SWP_NOACTIVATE | (primary || phase != Phase::installed ? SWP_SHOWWINDOW : SWP_HIDEWINDOW));
    }
}

LRESULT CALLBACK paint(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR, DWORD_PTR) {
    switch (message) {
    case WM_ERASEBKGND: return 1;
    case WM_PRINTCLIENT:
    case WM_PAINT: {
        PAINTSTRUCT state{};
        HDC dc = message == WM_PAINT ? BeginPaint(window, &state) : reinterpret_cast<HDC>(wp);
        RECT rect;
        GetClientRect(window, &rect);
        Bitmap buffer(rect.right, rect.bottom);
        {
            Graphics g(&buffer);
            g.ScaleTransform(scale, scale);
            g.SetSmoothingMode(SmoothingModeAntiAlias);
            g.SetTextRenderingHint(TextRenderingHintClearTypeGridFit);
            if (window == panel) drawPage(g);
            else drawButton(g, window);
        }
        Graphics(dc).DrawImage(&buffer, Rect(0, 0, rect.right, rect.bottom));
        if (message == WM_PAINT) EndPaint(window, &state);
        return 0;
    }
    case WM_SETFOCUS: case WM_KILLFOCUS: case WM_ENABLE: case WM_MOUSELEAVE: case WM_UPDATEUISTATE:
        InvalidateRect(window, nullptr, FALSE);
        break;
    case WM_MOUSEMOVE: {
        TRACKMOUSEEVENT request{sizeof(request), TME_LEAVE, window, 0};
        TrackMouseEvent(&request);
        InvalidateRect(window, nullptr, FALSE);
        break;
    }
    case layoutMessage:
        layout();
        return 0;
    case WM_TIMER:
        if (window == panel && phase == Phase::installing && progress) {
            const auto maxPos = SendMessage(progress, PBM_GETRANGE, FALSE, 0);
            if (maxPos > 0) {
                const int current = static_cast<int>(SendMessage(progress, PBM_GETPOS, 0, 0) * 100LL / maxPos);
                if (current > percent) {
                    percent = std::min(99, current);
                    InvalidateRect(panel, nullptr, FALSE);
                }
            }
        }
        break;
    case WM_NCDESTROY:
        RemoveWindowSubclass(window, paint, 1);
        break;
    }
    return DefSubclassProc(window, message, wp, lp);
}

// Windows broadcasts appearance changes to top-level windows. The painted
// page is a child, so listening only on that page misses a live mode switch.
LRESULT CALLBACK settings(HWND window, UINT message, WPARAM wp, LPARAM lp, UINT_PTR, DWORD_PTR) {
    if (message == WM_SETTINGCHANGE || message == WM_SYSCOLORCHANGE) theme();
    if (message == WM_NCDESTROY) {
        RemoveWindowSubclass(window, settings, 1);
        GdiplusShutdown(graphicsToken);
    }
    return DefSubclassProc(window, message, wp, lp);
}

BOOL CALLBACK findProgress(HWND window, LPARAM) {
    WCHAR name[80];
    GetClassName(window, name, 80);
    if (lstrcmpi(name, PROGRESS_CLASS) != 0) return TRUE;
    progress = window;
    return FALSE;
}

// NSIS passes arguments in order on a linked stack allocated with GlobalAlloc.
struct Argument { Argument* next; WCHAR value[1]; };
std::wstring take(Argument** stack) {
    Argument* arg = *stack;
    *stack = arg->next;
    std::wstring result = arg->value;
    GlobalFree(arg);
    return result;
}
}

extern "C" __declspec(dllexport) void __cdecl Stage(HWND parent, int, WCHAR*, Argument** stack, void*) {
    phase = static_cast<Phase>(std::stoi(take(stack)));
    destination = take(stack);
    version = take(stack);
    wizard = parent;
    if (!panel) {
        GdiplusStartupInput input;
        GdiplusStartup(&graphicsToken, &input, nullptr);
        scale = static_cast<float>(GetDpiForWindow(parent)) / 96;
        RECT client, frame;
        GetClientRect(parent, &client);
        GetWindowRect(parent, &frame);
        int w = px(width) + frame.right - frame.left - client.right;
        int h = px(height) + frame.bottom - frame.top - client.bottom;
        SetWindowPos(parent, nullptr, (frame.left + frame.right - w)/2, (frame.top + frame.bottom - h)/2,
            w, h, SWP_NOZORDER | SWP_NOACTIVATE);
        nextButton = GetDlgItem(parent, IDOK);
        cancelButton = GetDlgItem(parent, IDCANCEL);
        panel = CreateWindow(L"STATIC", L"", WS_CHILD | WS_CLIPSIBLINGS, 0, 0, 0, 0,
                             parent, nullptr, GetModuleHandle(nullptr), nullptr);
        SetWindowSubclass(parent, settings, 1, 0);
        for (HWND window : {panel, nextButton, cancelButton}) SetWindowSubclass(window, paint, 1, 0);
    }
    percent = phase == Phase::installed ? 100 : 0;
    if (phase == Phase::installing) {
        EnumChildWindows(parent, findProgress, 0);
        SetTimer(panel, 1, 80, nullptr);
    } else {
        KillTimer(panel, 1);
    }
    SetWindowText(panel, phase == Phase::installed ? L"Installed" :
                         phase == Phase::installing ? L"Installing" : L"Downloaded");
    theme();
    layout();
    PostMessage(panel, layoutMessage, 0, 0);
}
