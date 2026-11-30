import {
  autostartEnabled,
  getSettingsState,
  isTauriRuntime,
  isWindowsPlatform,
  listCharacters,
  listRunningApps,
  onCharactersUpdated,
  onPetSettings,
  onSettingsPanelStatus,
  openPrivacySettings,
  petHidden,
  pickFullscreenApp,
  quitApp,
  reloadCharacters,
  requestPermission,
  resetPosition,
  setAutostartState,
  setPetHidden,
  updateSettings,
} from "./ipc";
import { SoundPreviewPlayer, type PreviewToneKey } from "./sound-preview";
import {
  APP_DISPLAY_VERSION,
  DEFAULT_PERMISSIONS,
  DEFAULT_SETTINGS,
  type AutostartState,
  type CharacterCatalog,
  type CharacterEntry,
  type FullscreenTarget,
  type InputStatusSnapshot,
  type PermissionState,
  type RunningApp,
  type Settings,
  type SettingsPageId,
} from "./types";

export interface MountSettingsOptions {
  isWindow?: boolean;
  initialPage?: SettingsPageId;
  onClose?: () => void;
}

export interface SettingsPanelHandle {
  setPage: (page: SettingsPageId) => void;
  report: (err: unknown) => void;
  dispose: () => void;
}

const FALLBACK_ERROR_TEXT = "这次操作没有完成，请从菜单栏重试。";

const NAV_ITEMS: ReadonlyArray<{ id: SettingsPageId; label: string; icon: string }> = [
  {
    id: "general",
    label: "通用",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2" fill="var(--pref-side)"/><circle cx="15" cy="12" r="2" fill="var(--pref-side)"/><circle cx="11" cy="17" r="2" fill="var(--pref-side)"/></svg>`,
  },
  {
    id: "input",
    label: "键鼠同步",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 10h.01M10.5 10h.01M14 10h.01M17.5 10h.01M8 14h8"/></svg>`,
  },
  {
    id: "privacy",
    label: "隐私与权限",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z"/></svg>`,
  },
  {
    id: "about",
    label: "关于",
    icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="10.5" x2="12" y2="16"/><circle cx="12" cy="7.5" r="0.6" fill="currentColor"/></svg>`,
  },
];

const POWER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v8"/><path d="M6.8 6.8a8 8 0 1 0 10.4 0"/></svg>`;
const CLOSE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatCharacterSource(entry: CharacterEntry): string {
  if (entry.builtin || entry.source === "builtin") return "内置";
  if (entry.source === "agent") return "自定义 · Agent";
  if (entry.source === "manual") return "自定义 · 手动";
  return "自定义";
}

function formatCharacterFamily(family: string | null | undefined): string {
  switch (family) {
    case "feline":
      return "猫科";
    case "canine":
      return "犬科";
    case "leporid":
      return "兔形";
    case "avian":
      return "鸟";
    case "generic":
      return "通用";
    default:
      return "";
  }
}

function resolveSelectedCharacterId(breed: string, catalog: CharacterCatalog): string {
  const raw = (breed || "").trim();
  for (const entry of catalog.characters) {
    if (!entry.available) continue;
    if (entry.id === raw) return entry.id;
    if (entry.spec?.aliases?.includes(raw)) return entry.id;
  }
  return catalog.defaultId || "huangzongzi";
}

function parseQueryParams(): {
  page: SettingsPageId | null;
  theme: "light" | "dark" | null;
} {
  if (typeof window === "undefined") return { page: null, theme: null };
  const params = new URLSearchParams(window.location.search);
  const rawPage = params.get("page");
  const page: SettingsPageId | null =
    rawPage === "general" ||
    rawPage === "input" ||
    rawPage === "privacy" ||
    rawPage === "about"
      ? rawPage
      : null;
  const rawTheme = params.get("theme");
  const theme: "light" | "dark" | null =
    rawTheme === "light" || rawTheme === "dark" ? rawTheme : null;
  return { page, theme };
}

function resolveDisplayVersion(backendVersion: string | undefined): string {
  if (backendVersion && backendVersion.trim()) {
    return backendVersion;
  }
  return APP_DISPLAY_VERSION;
}

function normalizeSettings(raw?: Partial<Settings>): Settings {
  const rawBubbleScale = raw?.bubbleScale;
  const bubbleScale =
    typeof rawBubbleScale === "number" && Number.isFinite(rawBubbleScale)
      ? Math.max(0.5, Math.min(2.0, rawBubbleScale))
      : DEFAULT_SETTINGS.bubbleScale;
  const merged: Settings = {
    ...DEFAULT_SETTINGS,
    ...raw,
    bubbleScale,
    fullscreenTargets: Array.isArray(raw?.fullscreenTargets)
      ? raw.fullscreenTargets.map((item) => ({
          id: typeof item.id === "string" ? item.id : "",
          name:
            typeof item.name === "string" && item.name.trim()
              ? item.name
              : typeof item.id === "string"
                ? item.id
                : "",
          ...(typeof item.dir === "string" && item.dir ? { dir: item.dir } : {}),
        }))
      : [],
  };
  return merged;
}

function renderSwitchRow(
  settingKey: keyof Settings,
  label: string,
  description: string,
): string {
  return `
    <div class="pref-row">
      <div class="pref-text">
        <span class="pref-label">${escapeHtml(label)}</span>
        <p>${escapeHtml(description)}</p>
      </div>
      <button
        type="button"
        class="switch"
        role="switch"
        aria-checked="false"
        aria-label="${escapeHtml(label)}"
        data-setting="${escapeHtml(String(settingKey))}"
      ><span></span></button>
    </div>
  `;
}

function renderSoundCard(kind: "keyboard" | "mouse"): string {
  const isKeyboard = kind === "keyboard";
  const toggleKey: keyof Settings = isKeyboard ? "keyboardSound" : "mouseSound";
  const toggleLabel = isKeyboard ? "键盘敲击声" : "鼠标点击声";
  const toggleDesc = isKeyboard
    ? "实际按下时播放一次，长按不会连续播放。"
    : "点击左键、右键或中键时播放。";
  const toneLabel = isKeyboard ? "键盘音色" : "鼠标音色";
  const toneId = isKeyboard ? "keyboard-tone" : "mouse-tone";
  const previewId = isKeyboard ? "keyboard-preview" : "mouse-preview";
  const previewAria = isKeyboard ? "试听键盘音色" : "试听鼠标音色";
  const volumeLabel = isKeyboard ? "键盘音量" : "鼠标音量";
  const volumeId = isKeyboard ? "keyboard-volume" : "mouse-volume";
  const outputId = isKeyboard ? "keyboard-value" : "mouse-value";
  const options = isKeyboard
    ? [
        { value: "mx-clear", label: "MX Clear · 段落轴" },
        { value: "mx-blue", label: "MX Blue · 青轴" },
      ]
    : [
        { value: "crisp", label: "清脆点击" },
        { value: "g502", label: "罗技 G502" },
      ];

  return `
    <div class="pref-group">
      ${renderSwitchRow(toggleKey, toggleLabel, toggleDesc)}
      <div class="pref-row">
        <div class="pref-text">
          <label class="pref-label" for="${toneId}">${toneLabel}</label>
        </div>
        <div class="pref-control">
          <select id="${toneId}" class="breed-select">
            ${options
              .map(
                (opt) =>
                  `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`,
              )
              .join("")}
          </select>
          <button
            id="${previewId}"
            type="button"
            class="secondary-button"
            aria-label="${previewAria}"
          >试听</button>
        </div>
      </div>
      <div class="pref-row">
        <div class="pref-text">
          <label class="pref-label" for="${volumeId}">${volumeLabel}</label>
        </div>
        <div class="scale-control">
          <input id="${volumeId}" type="range" min="0" max="100" step="1" value="100" />
          <output id="${outputId}" for="${volumeId}">100%</output>
        </div>
      </div>
    </div>
  `;
}

export async function mountSettingsPanel(
  root: HTMLElement,
  options: MountSettingsOptions = {},
): Promise<SettingsPanelHandle> {
  const isDesktop = isTauriRuntime();
  const isWindows = isWindowsPlatform();
  const isWindowsDesktop = isDesktop && isWindows;
  const query = parseQueryParams();
  const soundPlayer = new SoundPreviewPlayer();

  let currentPage: SettingsPageId = query.page ?? options.initialPage ?? "general";
  let settings: Settings = normalizeSettings(DEFAULT_SETTINGS);
  let characterCatalog: CharacterCatalog = {
    characters: [],
    defaultId: "huangzongzi",
    userDir: "",
  };
  let reloadingCharacters = false;
  let isPetHidden = false;
  let autostart: AutostartState = { enabled: false, requiresApproval: false };
  let autostartPending = false;
  let statusLoaded = false;
  let status: InputStatusSnapshot = {
    permissions: { ...DEFAULT_PERMISSIONS },
    paused: false,
    systemPrivacy: false,
    privacy: false,
  };
  let displayVersion = APP_DISPLAY_VERSION;
  let scaleTimer: number | null = null;
  let bubbleScaleTimer: number | null = null;
  let toastTimer: number | null = null;
  let disposed = false;

  const aboutPrivacyThirdParagraph = isWindowsDesktop
    ? "首次打开时系统可能拦截（安装包没有代码签名）。Windows：点「更多信息」→「仍要运行」。"
    : "首次打开时系统可能拦截（安装包没有代码签名）。macOS：弹窗里点「完成」→ 系统设置 → 隐私与安全性 → 往下滚找到 Dorami Pet → 点「仍要打开」→ 输入密码 → 再点一次「打开」。";

  root.innerHTML = `
    <div
      class="settings-panel"
      role="dialog"
      aria-label="Dorami Pet 设置"
      ${query.theme ? `data-theme="${query.theme}"` : ""}
    >
      <div class="panel-titlebar" data-tauri-drag-region></div>
      <button
        id="close-settings"
        type="button"
        class="icon-button"
        aria-label="关闭设置"
      >${CLOSE_ICON}</button>

      <div class="panel-layout">
        <aside class="panel-sidebar">
          <h2>设置</h2>
          <nav aria-label="设置分类">
            ${NAV_ITEMS.map(
              (item) => `
              <button
                type="button"
                data-page="${item.id}"
                ${item.id === currentPage ? 'aria-current="page"' : ""}
              >
                ${item.icon}
                <span>${item.label}</span>
              </button>
            `,
            ).join("")}
          </nav>
          <footer class="panel-footer">
            <div class="panel-brand">
              <strong>Dorami Pet</strong>
              <span id="sidebar-version">${escapeHtml(displayVersion)}</span>
            </div>
            <button
              id="quit"
              type="button"
              class="icon-button"
              aria-label="退出 Dorami Pet"
              title="退出 Dorami Pet"
            >${POWER_ICON}</button>
          </footer>
        </aside>

        <div class="panel-scroll">
          <div class="panel-content">
            <section id="page-general" class="settings-page" ${currentPage === "general" ? "" : "hidden"}>
              <h1>通用</h1>

              <h3>外观与动效</h3>
              <div class="pref-group">
                <div class="pref-row pref-row-stack character-row">
                  <div class="character-header">
                    <div class="pref-text">
                      <span class="pref-label">角色</span>
                      <p>支持内置角色与自定义角色包，点击即可切换。</p>
                    </div>
                    <button
                      id="reload-characters"
                      type="button"
                      class="secondary-button"
                    >重新扫描</button>
                  </div>
                  <div
                    id="character-list"
                    class="character-list"
                    role="radiogroup"
                    aria-label="角色列表"
                  ></div>
                </div>
                ${renderSwitchRow("handoverAnimation", "交换动画", "切换角色时播放两只桌宠相遇、对峙和交接的动作。")}
                ${renderSwitchRow("duelVoice", "对峙配音", "交换动画中，两只猫对峙时播放猫叫声。")}
                <div class="pref-row">
                  <div class="pref-text">
                    <label class="pref-label" for="scale">桌宠大小</label>
                  </div>
                  <div class="scale-control">
                    <input id="scale" type="range" min="40" max="140" step="5" value="100" />
                    <output id="scale-value" for="scale">100%</output>
                  </div>
                </div>
                <div class="pref-row">
                  <div class="pref-text">
                    <label class="pref-label" for="bubble-scale">气泡大小</label>
                  </div>
                  <div class="scale-control">
                    <input id="bubble-scale" type="range" min="50" max="200" step="5" value="100" />
                    <output id="bubble-scale-value" for="bubble-scale">100%</output>
                  </div>
                </div>
                ${renderSwitchRow("reducedMotion", "减少动态效果", "减轻身体晃动和回弹，保留敲击反馈。")}
              </div>

              <h3>行为</h3>
              <div class="pref-group">
                <div class="pref-row">
                  <div class="pref-text">
                    <span class="pref-label">显示桌宠</span>
                    <p>关闭后桌宠会隐藏，可从菜单栏（托盘）图标重新打开设置。</p>
                  </div>
                  <button
                    id="visible-switch"
                    type="button"
                    class="switch"
                    role="switch"
                    aria-checked="true"
                    aria-label="显示桌宠"
                  ><span></span></button>
                </div>
                ${renderSwitchRow(
                  "hideInFullscreen",
                  "工作/视频模式",
                  "选择本机应用，全屏时自动隐藏 Dorami Pet。（游戏独占全屏 Dorami Pet 无法置顶，其他窗口模式不受影响）",
                )}
                <div class="fullscreen-block">
                  <div class="pref-actions">
                    <button id="add-fullscreen-app" type="button" class="secondary-button">添加应用…</button>
                    <button
                      id="browse-fullscreen-app"
                      type="button"
                      class="secondary-button"
                      ${isWindowsDesktop ? "" : "hidden"}
                    >浏览文件…</button>
                  </div>
                  <div id="running-apps" class="running-apps-wrap"></div>
                  <div id="fullscreen-apps"></div>
                </div>
              </div>

              <h3>桌面窗口</h3>
              <div class="pref-group">
                ${renderSwitchRow("alwaysOnTop", "始终置顶", "让小猫显示在其他窗口上方。")}
                ${renderSwitchRow(
                  "clickThrough",
                  "鼠标穿透",
                  "点击会穿过小猫落到后面的窗口。需要关闭时，用菜单栏（托盘）图标里的「切换完全穿透」；重启应用也会自动关闭。",
                )}
                <div class="pref-row">
                  <div class="pref-text">
                    <span class="pref-label">桌宠位置</span>
                    <p>将小猫移回屏幕可见区域。</p>
                  </div>
                  <button id="reset-position" type="button" class="secondary-button">找回桌宠</button>
                </div>
              </div>
            </section>

            <section id="page-input" class="settings-page" ${currentPage === "input" ? "" : "hidden"}>
              <h1>键鼠同步</h1>

              <h3>连接状态</h3>
              <div class="pref-group">
                <div class="pref-row">
                  <div class="pref-text">
                    <span class="pref-label">全局键鼠监听</span>
                    <p id="permission-description">正在获取连接状态…</p>
                  </div>
                  <span id="permission-badge" class="connection-status" role="status">检测中</span>
                </div>
                <div id="connection-help" class="pref-row" hidden>
                  <div class="pref-text">
                    <p>在「系统设置 → 隐私与安全性 → 输入监控」中开启 Dorami Pet。</p>
                  </div>
                  <button type="button" class="secondary-button" data-open-privacy>查看权限</button>
                </div>
                ${renderSwitchRow("paused", "暂停键鼠同步", "暂停期间，小猫会停止跟随键盘和鼠标。")}
              </div>

              <h3>键盘反馈</h3>
              <div class="pref-group">
                ${renderSwitchRow("showKeyBubbles", "按键气泡", "按下键盘时，在小猫的键盘上方显示键名。")}
                ${renderSwitchRow("showKeyLabels", "键帽刻字", "在小猫的键盘上显示按键字符。")}
              </div>

              <h3>键鼠音效</h3>
              ${renderSoundCard("keyboard")}
              ${renderSoundCard("mouse")}
            </section>

            <section id="page-privacy" class="settings-page" ${currentPage === "privacy" ? "" : "hidden"}>
              <h1>隐私与权限</h1>

              <h3>隐私</h3>
              <div class="pref-group">
                ${renderSwitchRow("privacyMode", "隐私模式", "打字时只显示双爪轻拍，隐藏键名和具体键位。")}
              </div>
              <p class="pref-note">键鼠状态只在本机内存中处理。系统安全输入生效时，小猫会暂停键盘反馈。</p>

              <h3>启动方式</h3>
              <div class="pref-group">
                <div class="pref-row">
                  <div class="pref-text">
                    <span class="pref-label">开机自启</span>
                    <p id="autostart-description">登录系统时自动打开 Dorami Pet。</p>
                  </div>
                  <button
                    id="autostart-switch"
                    type="button"
                    class="switch"
                    role="switch"
                    aria-checked="false"
                    aria-label="开机自启"
                  ><span></span></button>
                </div>
              </div>

              <h3>系统权限</h3>
              ${
                isWindowsDesktop
                  ? `<p class="pref-note">Windows 会在应用启动时连接键鼠。可在「键鼠同步」中暂停，也可以随时开启隐私模式。</p>`
                  : ""
              }
              <div class="pref-group" ${isWindowsDesktop ? "hidden" : ""}>
                <div class="pref-row">
                  <div class="pref-text">
                    <span class="pref-label">输入监控</span>
                    <p id="input-permission-note">允许小猫在其他应用中跟随键盘和鼠标。</p>
                  </div>
                  <div class="pref-control">
                    <button id="request-input" type="button" class="primary-button">开启输入监控</button>
                    <button id="open-input-settings" type="button" class="secondary-button">系统设置 ↗</button>
                  </div>
                </div>
                <div class="pref-row">
                  <div class="pref-text">
                    <span class="pref-label">辅助功能</span>
                    <p>帮助识别部分密码输入框。输入敏感信息时，可主动开启隐私模式。</p>
                  </div>
                  <button id="request-accessibility" type="button" class="secondary-button">授权辅助功能</button>
                </div>
              </div>
            </section>

            <section id="page-about" class="settings-page" ${currentPage === "about" ? "" : "hidden"}>
              <h1>关于</h1>

              <div class="pref-group about-brand">
                <div class="about-brand-head">
                  <strong>Dorami Pet</strong>
                  <span id="about-version">版本 ${escapeHtml(displayVersion)}</span>
                </div>
                <p>一只陪你敲键盘的猫。</p>
              </div>

              <h3>关于隐私</h3>
              <div class="pref-group notes">
                <p>Dorami Pet 完全免费，不采集任何信息，不保存按键记录，不上传任何数据。</p>
                <p>应用完全离线运行，不会发起任何网络请求，也不携带设备标识。</p>
                <p>${escapeHtml(aboutPrivacyThirdParagraph)}</p>
              </div>
            </section>
          </div>
        </div>
      </div>

      <div id="panel-toast" role="status" aria-live="polite"></div>
    </div>
  `;

  const panelScroll = root.querySelector<HTMLElement>(".panel-scroll")!;
  const toastEl = root.querySelector<HTMLElement>("#panel-toast")!;
  const sidebarVersionEl = root.querySelector<HTMLElement>("#sidebar-version")!;
  const aboutVersionEl = root.querySelector<HTMLElement>("#about-version")!;
  const characterListEl = root.querySelector<HTMLElement>("#character-list")!;
  const reloadCharactersBtn = root.querySelector<HTMLButtonElement>("#reload-characters")!;
  const scaleInput = root.querySelector<HTMLInputElement>("#scale")!;
  const scaleOutput = root.querySelector<HTMLOutputElement>("#scale-value")!;
  const bubbleScaleInput = root.querySelector<HTMLInputElement>("#bubble-scale")!;
  const bubbleScaleOutput = root.querySelector<HTMLOutputElement>("#bubble-scale-value")!;
  const visibleSwitch = root.querySelector<HTMLButtonElement>("#visible-switch")!;
  const addFullscreenBtn = root.querySelector<HTMLButtonElement>("#add-fullscreen-app")!;
  const browseFullscreenBtn = root.querySelector<HTMLButtonElement>("#browse-fullscreen-app")!;
  const runningAppsEl = root.querySelector<HTMLElement>("#running-apps")!;
  const fullscreenAppsEl = root.querySelector<HTMLElement>("#fullscreen-apps")!;
  const resetPosBtn = root.querySelector<HTMLButtonElement>("#reset-position")!;
  const permDescEl = root.querySelector<HTMLElement>("#permission-description")!;
  const permBadgeEl = root.querySelector<HTMLElement>("#permission-badge")!;
  const connectionHelpEl = root.querySelector<HTMLElement>("#connection-help")!;
  const keyboardToneSelect = root.querySelector<HTMLSelectElement>("#keyboard-tone")!;
  const keyboardPreviewBtn = root.querySelector<HTMLButtonElement>("#keyboard-preview")!;
  const keyboardVolInput = root.querySelector<HTMLInputElement>("#keyboard-volume")!;
  const keyboardVolOutput = root.querySelector<HTMLOutputElement>("#keyboard-value")!;
  const mouseToneSelect = root.querySelector<HTMLSelectElement>("#mouse-tone")!;
  const mousePreviewBtn = root.querySelector<HTMLButtonElement>("#mouse-preview")!;
  const mouseVolInput = root.querySelector<HTMLInputElement>("#mouse-volume")!;
  const mouseVolOutput = root.querySelector<HTMLOutputElement>("#mouse-value")!;
  const autostartSwitch = root.querySelector<HTMLButtonElement>("#autostart-switch")!;
  const autostartDescEl = root.querySelector<HTMLElement>("#autostart-description")!;
  const inputPermNoteEl = root.querySelector<HTMLElement>("#input-permission-note")!;
  const requestInputBtn = root.querySelector<HTMLButtonElement>("#request-input")!;
  const openInputSettingsBtn = root.querySelector<HTMLButtonElement>("#open-input-settings")!;
  const requestAccessibilityBtn = root.querySelector<HTMLButtonElement>("#request-accessibility")!;
  const quitBtn = root.querySelector<HTMLButtonElement>("#quit")!;
  const closeBtn = root.querySelector<HTMLButtonElement>("#close-settings")!;

  const showToast = (message: string) => {
    if (disposed) return;
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
    }
    toastTimer = window.setTimeout(() => {
      toastEl.classList.remove("is-visible");
      toastTimer = null;
    }, 3200);
  };

  const reportError = (err: unknown) => {
    if (typeof err === "string" && err.trim()) {
      showToast(err);
      return;
    }
    showToast(FALLBACK_ERROR_TEXT);
  };

  const updateRangeVisual = (input: HTMLInputElement, output: HTMLOutputElement) => {
    const min = Number(input.min);
    const max = Number(input.max);
    const val = Number(input.value);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty("--filled", `${Math.max(0, Math.min(100, pct))}%`);
    output.textContent = `${Math.round(val)}%`;
  };

  const setPage = (nextPage: SettingsPageId, focusNav = false) => {
    currentPage = nextPage;
    root.querySelectorAll<HTMLButtonElement>(".panel-sidebar nav button").forEach((btn) => {
      const active = btn.dataset.page === nextPage;
      if (active) {
        btn.setAttribute("aria-current", "page");
        if (focusNav) btn.focus();
      } else {
        btn.removeAttribute("aria-current");
      }
    });
    root.querySelectorAll<HTMLElement>(".settings-page").forEach((section) => {
      section.hidden = section.id !== `page-${nextPage}`;
    });
    panelScroll.scrollTop = 0;
  };

  const renderFullscreenTargets = () => {
    const list = settings.fullscreenTargets;
    if (!list.length) {
      fullscreenAppsEl.innerHTML = `<p class="fullscreen-empty">还没有添加应用。列表为空时，任何应用全屏都不会隐藏。</p>`;
      return;
    }
    fullscreenAppsEl.innerHTML = `
      <div class="pill-row">
        ${list
          .map((item, idx) => {
            const name = item.name?.trim() || item.id;
            return `
            <span class="app-pill" title="${escapeHtml(item.id)}">
              <span class="app-pill-name">${escapeHtml(name)}</span>
              <button
                type="button"
                class="app-pill-remove"
                data-fullscreen-remove="${idx}"
                aria-label="移除 ${escapeHtml(name)}"
              >×</button>
            </span>
          `;
          })
          .join("")}
      </div>
    `;
  };

  const renderRunningApps = (apps: RunningApp[]) => {
    const existingIds = new Set(settings.fullscreenTargets.map((item) => item.id));
    const filtered = apps.filter((item) => item.id && !existingIds.has(item.id));
    if (!filtered.length) {
      runningAppsEl.innerHTML = `<p class="fullscreen-empty">没有可添加的正在运行的应用，试试「浏览文件…」。</p>`;
      return;
    }
    runningAppsEl.innerHTML = `
      <div class="running-apps">
        ${filtered
          .map(
            (app) => `
          <button
            type="button"
            class="running-app"
            data-running-id="${escapeHtml(app.id)}"
            data-running-name="${escapeHtml(app.appName)}"
            data-running-dir="${escapeHtml(app.dir ?? "")}"
            title="${escapeHtml(app.title || app.appName)}"
          >
            <span class="running-app-name">${escapeHtml(app.appName)}</span>
            <span class="running-app-title">${escapeHtml(app.title)}</span>
          </button>
        `,
          )
          .join("")}
      </div>
    `;
  };

  const renderVisibleSwitch = () => {
    if (!isDesktop) {
      visibleSwitch.disabled = true;
      visibleSwitch.setAttribute("aria-checked", "true");
      return;
    }
    visibleSwitch.disabled = false;
    visibleSwitch.setAttribute("aria-checked", String(!isPetHidden));
  };

  const renderAutostart = () => {
    autostartSwitch.disabled = !isDesktop || autostartPending;
    autostartSwitch.setAttribute("aria-checked", String(isDesktop && autostart.enabled));
    if (!isDesktop) {
      autostartDescEl.textContent = "浏览器预览不支持开机自启。";
    } else if (autostart.requiresApproval) {
      autostartDescEl.textContent =
        "已登记，请到「系统设置 → 通用 → 登录项」中允许 Dorami Pet。";
    } else {
      autostartDescEl.textContent = "登录系统时自动打开 Dorami Pet。";
    }
  };

  const renderStatus = () => {
    const perms: PermissionState = status.permissions ?? DEFAULT_PERMISSIONS;
    const listenerRunning = Boolean(perms.listenerRunning);
    const inputMonitoring = Boolean(perms.inputMonitoring);
    const accessibility = Boolean(perms.accessibility);
    const paused = Boolean(status.paused || settings.paused);
    const systemPrivacy = Boolean(status.systemPrivacy);

    if (!isDesktop) {
      permBadgeEl.textContent = "预览";
      permBadgeEl.classList.remove("is-ready");
      permDescEl.textContent = "浏览器预览仅响应当前页面。";
      connectionHelpEl.hidden = true;
    } else if (!statusLoaded) {
      permBadgeEl.textContent = "检测中";
      permBadgeEl.classList.remove("is-ready");
      permDescEl.textContent = "正在获取连接状态…";
      connectionHelpEl.hidden = true;
    } else if (listenerRunning) {
      permBadgeEl.textContent = "已连接";
      permBadgeEl.classList.add("is-ready");
      if (paused) {
        permDescEl.textContent = "同步已暂停，小猫暂时不会响应键鼠。";
      } else if (systemPrivacy) {
        permDescEl.textContent = "系统安全输入保护中，键盘反馈已暂停。";
      } else if (settings.privacyMode) {
        permDescEl.textContent = "隐私模式已开启，打字时只显示匿名轻拍。";
      } else {
        permDescEl.textContent = "小猫正在跟随键盘和鼠标。";
      }
      connectionHelpEl.hidden = true;
    } else {
      permBadgeEl.classList.remove("is-ready");
      if (isWindowsDesktop || inputMonitoring) {
        permBadgeEl.textContent = "连接中";
      } else {
        permBadgeEl.textContent = "待授权";
      }
      if (isWindowsDesktop) {
        permDescEl.textContent = "正在连接键鼠。如果持续未连接，请退出并重新打开应用。";
      } else if (perms.message) {
        permDescEl.textContent = perms.message;
      } else {
        permDescEl.textContent = "等待输入监控连接。";
      }
      connectionHelpEl.hidden = listenerRunning || inputMonitoring;
    }

    // Privacy page permissions controls (macOS / preview)
    requestInputBtn.hidden = !isDesktop || inputMonitoring || listenerRunning;
    openInputSettingsBtn.disabled = !isDesktop;
    requestAccessibilityBtn.disabled = !isDesktop || accessibility;
    requestAccessibilityBtn.textContent = accessibility ? "已授权" : "授权辅助功能";

    if (!isDesktop) {
      inputPermNoteEl.textContent = "桌面版可开启全局监听。";
    } else if (inputMonitoring || listenerRunning) {
      inputPermNoteEl.textContent = "已允许小猫在其他应用中监听键鼠。";
    } else {
      inputPermNoteEl.textContent =
        "在「隐私与安全性 → 输入监控」中开启 Dorami Pet，按系统提示重新打开。";
    }
  };

  const renderCharacterList = () => {
    const entries = characterCatalog.characters;
    if (!entries.length) {
      characterListEl.innerHTML = `<p class="fullscreen-empty">正在加载角色列表…</p>`;
      return;
    }

    const activeId = resolveSelectedCharacterId(settings.breed, characterCatalog);

    characterListEl.innerHTML = entries
      .map((entry) => {
        const sourceLabel = formatCharacterSource(entry);
        const familyLabel = formatCharacterFamily(entry.family);
        if (!entry.available) {
          const reason = entry.errorMessage || "角色包格式有误，无法加载。";
          const codeTitle = entry.errorCode ? `${entry.errorCode}: ${reason}` : reason;
          return `
            <div
              class="character-item is-invalid"
              aria-disabled="true"
              data-character-id="${escapeHtml(entry.id)}"
              title="${escapeHtml(codeTitle)}"
            >
              <div class="character-item-main">
                <span class="character-swatch is-invalid" aria-hidden="true">!</span>
                <div class="character-item-info">
                  <div class="character-item-head">
                    <span class="character-item-name">${escapeHtml(entry.name)}</span>
                    <span class="character-badge">${escapeHtml(sourceLabel)}</span>
                    <span class="character-badge is-error">不可用</span>
                  </div>
                  <p class="character-item-error">${escapeHtml(reason)}</p>
                </div>
              </div>
            </div>
          `;
        }

        const selected = entry.id === activeId;
        const bodyColor = entry.spec?.palette.body || "#d79754";
        const outlineColor = entry.spec?.palette.outline || "#8c603d";
        return `
          <button
            type="button"
            class="character-item${selected ? " is-selected" : ""}"
            role="radio"
            aria-checked="${selected ? "true" : "false"}"
            data-character-id="${escapeHtml(entry.id)}"
          >
            <div class="character-item-main">
              <span
                class="character-swatch"
                style="background:${escapeHtml(bodyColor)};border-color:${escapeHtml(outlineColor)}"
                aria-hidden="true"
              ></span>
              <div class="character-item-info">
                <div class="character-item-head">
                  <span class="character-item-name">${escapeHtml(entry.name)}</span>
                  <span class="character-badge">${escapeHtml(sourceLabel)}</span>
                  ${familyLabel ? `<span class="character-badge is-family">${escapeHtml(familyLabel)}</span>` : ""}
                </div>
                ${entry.description ? `<p class="character-item-desc">${escapeHtml(entry.description)}</p>` : ""}
              </div>
            </div>
            <span class="character-item-state">${selected ? "使用中" : ""}</span>
          </button>
        `;
      })
      .join("");
  };

  const renderSettings = () => {
    renderCharacterList();
    const scalePercent = Math.max(40, Math.min(140, Math.round(settings.scale * 100)));
    scaleInput.value = String(scalePercent);
    updateRangeVisual(scaleInput, scaleOutput);

    const bubbleScalePercent = Math.max(
      50,
      Math.min(
        200,
        Math.round((Number.isFinite(settings.bubbleScale) ? settings.bubbleScale : 1) * 100),
      ),
    );
    bubbleScaleInput.value = String(bubbleScalePercent);
    updateRangeVisual(bubbleScaleInput, bubbleScaleOutput);

    keyboardToneSelect.value =
      settings.keyboardTone === "mx-clear" ? "mx-clear" : "mx-blue";
    mouseToneSelect.value = settings.mouseTone === "g502" ? "g502" : "crisp";

    const kVol = Math.max(0, Math.min(100, Math.round(settings.keyboardVolume)));
    keyboardVolInput.value = String(kVol);
    updateRangeVisual(keyboardVolInput, keyboardVolOutput);

    const mVol = Math.max(0, Math.min(100, Math.round(settings.mouseVolume)));
    mouseVolInput.value = String(mVol);
    updateRangeVisual(mouseVolInput, mouseVolOutput);

    root.querySelectorAll<HTMLButtonElement>("[data-setting]").forEach((btn) => {
      const key = btn.dataset.setting as keyof Settings;
      const checked = Boolean(settings[key]);
      btn.setAttribute("aria-checked", String(checked));
    });

    renderFullscreenTargets();
    renderStatus();
  };

  const commitPatch = async (patch: Partial<Settings>) => {
    const prev = settings;
    settings = normalizeSettings({ ...settings, ...patch });
    renderSettings();
    try {
      const updated = await updateSettings(patch);
      settings = normalizeSettings(updated);
      renderSettings();
    } catch (err) {
      settings = prev;
      renderSettings();
      reportError(err);
    }
  };

  const playSoundPreview = (tone: PreviewToneKey, volume: number) => {
    void soundPlayer.play(tone, volume).catch(() => {
      showToast("无法读取键鼠音效");
    });
  };

  // Sidebar navigation
  root.querySelectorAll<HTMLButtonElement>(".panel-sidebar nav button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.page as SettingsPageId | undefined;
      if (target) setPage(target);
    });
  });

  // Connection help jump to privacy page
  root.querySelector<HTMLButtonElement>("[data-open-privacy]")?.addEventListener("click", () => {
    setPage("privacy", true);
  });

  // Generic settings switches
  root.querySelectorAll<HTMLButtonElement>("[data-setting]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.setting as keyof Settings;
      const nextValue = !Boolean(settings[key]);
      void commitPatch({ [key]: nextValue } as Partial<Settings>);
    });
  });

  // Character list selection (apply immediately on click)
  characterListEl.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      "button.character-item[data-character-id]",
    );
    if (!btn) return;
    const id = btn.dataset.characterId;
    if (!id) return;
    void commitPatch({ breed: id });
  });

  // Reload characters button
  reloadCharactersBtn.addEventListener("click", async () => {
    if (reloadingCharacters) return;
    reloadingCharacters = true;
    reloadCharactersBtn.disabled = true;
    reloadCharactersBtn.textContent = "扫描中…";
    try {
      const updated = await reloadCharacters();
      characterCatalog = updated;
      renderCharacterList();
      const avail = updated.characters.filter((c) => c.available).length;
      const invalid = updated.characters.length - avail;
      if (invalid > 0) {
        showToast(`已重新扫描：${avail} 个可用，${invalid} 个不可用`);
      } else {
        showToast(`已重新扫描：共 ${avail} 个可用角色`);
      }
    } catch (err) {
      reportError(err);
    } finally {
      reloadingCharacters = false;
      reloadCharactersBtn.disabled = false;
      reloadCharactersBtn.textContent = "重新扫描";
    }
  });

  // Scale slider (120ms debounced on input, immediate on change)
  scaleInput.addEventListener("input", () => {
    updateRangeVisual(scaleInput, scaleOutput);
    if (scaleTimer !== null) {
      window.clearTimeout(scaleTimer);
    }
    const nextScale = Number((Number(scaleInput.value) / 100).toFixed(2));
    scaleTimer = window.setTimeout(() => {
      scaleTimer = null;
      void commitPatch({ scale: nextScale });
    }, 120);
  });

  scaleInput.addEventListener("change", () => {
    updateRangeVisual(scaleInput, scaleOutput);
    if (scaleTimer !== null) {
      window.clearTimeout(scaleTimer);
      scaleTimer = null;
    }
    const nextScale = Number((Number(scaleInput.value) / 100).toFixed(2));
    void commitPatch({ scale: nextScale });
  });

  // Bubble scale slider (120ms debounced on input, immediate on change)
  bubbleScaleInput.addEventListener("input", () => {
    updateRangeVisual(bubbleScaleInput, bubbleScaleOutput);
    if (bubbleScaleTimer !== null) {
      window.clearTimeout(bubbleScaleTimer);
    }
    const nextBubbleScale = Number((Number(bubbleScaleInput.value) / 100).toFixed(2));
    bubbleScaleTimer = window.setTimeout(() => {
      bubbleScaleTimer = null;
      void commitPatch({ bubbleScale: nextBubbleScale });
    }, 120);
  });

  bubbleScaleInput.addEventListener("change", () => {
    updateRangeVisual(bubbleScaleInput, bubbleScaleOutput);
    if (bubbleScaleTimer !== null) {
      window.clearTimeout(bubbleScaleTimer);
      bubbleScaleTimer = null;
    }
    const nextBubbleScale = Number((Number(bubbleScaleInput.value) / 100).toFixed(2));
    void commitPatch({ bubbleScale: nextBubbleScale });
  });

  // Show pet switch (non-persisted)
  visibleSwitch.addEventListener("click", async () => {
    if (!isDesktop) return;
    const prevHidden = isPetHidden;
    const targetHidden = !prevHidden;
    isPetHidden = targetHidden;
    renderVisibleSwitch();
    try {
      const resultHidden = await setPetHidden(targetHidden);
      const queried = await petHidden();
      isPetHidden = queried !== null ? queried : resultHidden;
      renderVisibleSwitch();
    } catch (err) {
      isPetHidden = prevHidden;
      renderVisibleSwitch();
      reportError(err);
    }
  });

  // Fullscreen app picker helper
  const handlePickFullscreenApp = async () => {
    try {
      const picked = await pickFullscreenApp();
      if (!picked || !picked.id) return;
      const name = picked.name?.trim() || picked.id;
      const exists = settings.fullscreenTargets.some((t) => t.id === picked.id);
      if (!exists) {
        const target: FullscreenTarget = {
          id: picked.id,
          name,
          ...(picked.dir ? { dir: picked.dir } : {}),
        };
        await commitPatch({
          fullscreenTargets: [...settings.fullscreenTargets, target],
        });
      }
      showToast(`已添加：${name}`);
    } catch (err) {
      reportError(err);
    }
  };

  addFullscreenBtn.addEventListener("click", async () => {
    if (isWindowsDesktop) {
      try {
        const apps = await listRunningApps();
        renderRunningApps(apps);
      } catch (err) {
        reportError(err);
      }
      return;
    }
    await handlePickFullscreenApp();
  });

  browseFullscreenBtn.addEventListener("click", () => {
    void handlePickFullscreenApp();
  });

  runningAppsEl.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(".running-app");
    if (!btn) return;
    const id = btn.dataset.runningId ?? "";
    if (!id) return;
    const name = btn.dataset.runningName?.trim() || id;
    const dir = btn.dataset.runningDir || undefined;
    runningAppsEl.innerHTML = "";
    if (settings.fullscreenTargets.some((item) => item.id === id)) return;
    const nextTargets: FullscreenTarget[] = [
      ...settings.fullscreenTargets,
      { id, name, ...(dir ? { dir } : {}) },
    ];
    void commitPatch({ fullscreenTargets: nextTargets });
  });

  fullscreenAppsEl.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
      "[data-fullscreen-remove]",
    );
    if (!btn) return;
    const idx = Number(btn.dataset.fullscreenRemove);
    if (!Number.isInteger(idx) || idx < 0 || idx >= settings.fullscreenTargets.length) return;
    const nextTargets = settings.fullscreenTargets.filter((_, i) => i !== idx);
    void commitPatch({ fullscreenTargets: nextTargets });
  });

  // Reset position
  resetPosBtn.addEventListener("click", async () => {
    if (!isDesktop) {
      showToast("桌面版可找回窗口位置。");
      return;
    }
    try {
      await resetPosition();
      showToast("小猫已回到可见的桌面位置。");
    } catch (err) {
      reportError(err);
    }
  });

  // Keyboard / Mouse audio tone & volume
  keyboardToneSelect.addEventListener("change", () => {
    const tone: PreviewToneKey =
      keyboardToneSelect.value === "mx-clear" ? "mx-clear" : "mx-blue";
    playSoundPreview(tone, Number(keyboardVolInput.value));
    void commitPatch({ keyboardTone: tone });
  });

  keyboardPreviewBtn.addEventListener("click", () => {
    const tone: PreviewToneKey =
      keyboardToneSelect.value === "mx-clear" ? "mx-clear" : "mx-blue";
    playSoundPreview(tone, Number(keyboardVolInput.value));
  });

  keyboardVolInput.addEventListener("input", () => {
    updateRangeVisual(keyboardVolInput, keyboardVolOutput);
  });

  keyboardVolInput.addEventListener("change", () => {
    updateRangeVisual(keyboardVolInput, keyboardVolOutput);
    const vol = Math.max(0, Math.min(100, Math.round(Number(keyboardVolInput.value))));
    const tone: PreviewToneKey =
      keyboardToneSelect.value === "mx-clear" ? "mx-clear" : "mx-blue";
    playSoundPreview(tone, vol);
    void commitPatch({ keyboardVolume: vol });
  });

  mouseToneSelect.addEventListener("change", () => {
    const tone: PreviewToneKey = mouseToneSelect.value === "g502" ? "g502" : "crisp";
    playSoundPreview(tone, Number(mouseVolInput.value));
    void commitPatch({ mouseTone: tone });
  });

  mousePreviewBtn.addEventListener("click", () => {
    const tone: PreviewToneKey = mouseToneSelect.value === "g502" ? "g502" : "crisp";
    playSoundPreview(tone, Number(mouseVolInput.value));
  });

  mouseVolInput.addEventListener("input", () => {
    updateRangeVisual(mouseVolInput, mouseVolOutput);
  });

  mouseVolInput.addEventListener("change", () => {
    updateRangeVisual(mouseVolInput, mouseVolOutput);
    const vol = Math.max(0, Math.min(100, Math.round(Number(mouseVolInput.value))));
    const tone: PreviewToneKey = mouseToneSelect.value === "g502" ? "g502" : "crisp";
    playSoundPreview(tone, vol);
    void commitPatch({ mouseVolume: vol });
  });

  // Autostart switch
  autostartSwitch.addEventListener("click", async () => {
    if (!isDesktop || autostartPending) return;
    const targetEnabled = !autostart.enabled;
    autostartPending = true;
    renderAutostart();
    let latestResult: AutostartState | null = null;
    try {
      latestResult = await setAutostartState(targetEnabled);
      autostart = latestResult;
      if (latestResult.requiresApproval) {
        showToast("已登记，请在系统设置里允许它。");
      } else if (latestResult.enabled) {
        showToast("已开启：下次登录系统时会自动打开。");
      }
    } catch (err) {
      reportError(err);
    } finally {
      const queried = await autostartEnabled();
      if (queried) {
        autostart = queried;
      } else if (latestResult) {
        autostart = latestResult;
      }
      autostartPending = false;
      renderAutostart();
    }
  });

  // Privacy permission buttons (macOS / preview)
  requestInputBtn.addEventListener("click", async () => {
    if (!isDesktop) return;
    try {
      const res = await requestPermission("inputMonitoring");
      if (res) {
        status = { ...status, permissions: res };
        renderStatus();
      }
      showToast("请在系统提示或「隐私与安全性 → 输入监控」中开启 Dorami Pet。");
    } catch (err) {
      reportError(err);
    }
  });

  openInputSettingsBtn.addEventListener("click", async () => {
    if (!isDesktop) return;
    try {
      await openPrivacySettings("inputMonitoring");
    } catch (err) {
      reportError(err);
    }
  });

  requestAccessibilityBtn.addEventListener("click", async () => {
    if (!isDesktop) return;
    try {
      const res = await requestPermission("accessibility");
      if (res) {
        status = { ...status, permissions: res };
        renderStatus();
      }
      showToast("请在系统设置中为 Dorami Pet 开启辅助功能。");
    } catch (err) {
      reportError(err);
    }
  });

  // Quit & Close buttons
  quitBtn.addEventListener("click", async () => {
    if (!isDesktop) {
      showToast("浏览器预览可以直接关闭标签页。");
      return;
    }
    try {
      await quitApp();
    } catch (err) {
      reportError(err);
    }
  });

  closeBtn.addEventListener("click", () => {
    soundPlayer.dispose();
    options.onClose?.();
  });

  // Initial state render
  renderSettings();
  renderVisibleSwitch();
  renderAutostart();

  // Fetch initial state & character catalog from backend (or preview fallback)
  try {
    const [initial, catalog] = await Promise.all([getSettingsState(), listCharacters()]);
    characterCatalog = catalog;
    settings = normalizeSettings(initial.settings);
    displayVersion = resolveDisplayVersion(initial.version);
    sidebarVersionEl.textContent = displayVersion;
    aboutVersionEl.textContent = `版本 ${displayVersion}`;

    const initialStatus = initial.status ?? initial.input;
    if (initialStatus) {
      status = initialStatus;
      statusLoaded = true;
    }

    if (isDesktop) {
      const queriedHidden = await petHidden();
      isPetHidden = queriedHidden !== null ? queriedHidden : Boolean(initial.petHidden);
      const queriedAuto = await autostartEnabled();
      autostart = queriedAuto ?? {
        enabled: Boolean(initial.autostartEnabled),
        requiresApproval: false,
      };
    } else {
      isPetHidden = false;
      autostart = { enabled: false, requiresApproval: false };
    }

    renderSettings();
    renderVisibleSwitch();
    renderAutostart();
  } catch (err) {
    reportError(err);
  }

  // Subscribe to backend events
  const unlistenCharacters = await onCharactersUpdated((catalog) => {
    if (disposed) return;
    characterCatalog = catalog;
    renderCharacterList();
  });

  const unlistenSettings = await onPetSettings((nextSettings) => {
    if (disposed) return;
    settings = normalizeSettings(nextSettings);
    renderSettings();
  });

  const unlistenPanelStatus = await onSettingsPanelStatus((payload) => {
    if (disposed || !payload || typeof payload !== "object") return;
    if ("permissions" in payload && payload.permissions) {
      status = {
        permissions: payload.permissions,
        paused: Boolean(payload.paused),
        systemPrivacy: Boolean(payload.systemPrivacy),
        privacy: payload.privacy,
      };
      statusLoaded = true;
      renderStatus();
    }
    if ("petHidden" in payload && typeof payload.petHidden === "boolean") {
      isPetHidden = payload.petHidden;
      renderVisibleSwitch();
    }
  });

  return {
    setPage: (page) => setPage(page),
    report: reportError,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (scaleTimer !== null) window.clearTimeout(scaleTimer);
      if (bubbleScaleTimer !== null) window.clearTimeout(bubbleScaleTimer);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      soundPlayer.dispose();
      unlistenCharacters();
      unlistenSettings();
      unlistenPanelStatus();
    },
  };
}
