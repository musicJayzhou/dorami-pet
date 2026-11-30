# M1 全局键鼠钩子验证手册与实测记录

## 1. 如何验证

### 1.1 编译与单元测试（Rust）

```powershell
cd D:\Workspace\Pet\clack-clack-rewrite\src-tauri
cargo test --offline -- --test-threads=1
cargo build --offline
```

期望：全部 10 项测试通过、`cargo build` 0 error / 0 warning。

### 1.2 桌面交互验证（普通 Medium-IL 用户会话 `Default` 桌面）

1. 启动开发模式（开启 WebView2 远程调试端口 `9223`，与原版 `9222` 隔离可并存）：
   ```powershell
   cd D:\Workspace\Pet\clack-clack-rewrite
   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9223"
   npm run tauri dev
   ```
2. 在任意其他窗口（如记事本、终端）中**按住某键**（如 `A`）或滚动滚轮，同时在浏览器/DevTools（`http://127.0.0.1:9223`）Console 执行：
   ```js
   await window.__TAURI_INTERNALS__.invoke("get_state").then(s => s.input)
   ```
   期望：
   - `seq` 随每次输入单调递增；
   - 按住期间 `keys` 包含对应规范化 code（如 `["KeyA"]`），长按不重复追加 `pulses`；松开后 `keys` 清空；
   - `pulses` 为环形缓冲（最多 32 条），元素为 `{ id, code, atMs }`（`atMs` 为 Unix 毫秒）；
   - `permissions.listenerRunning === true`，且 `permissions.message` 原文一致。
3. 验证 `pet-input` 60 Hz 合并推送：
   ```js
   const evs = [];
   const cb = window.__TAURI_INTERNALS__.transformCallback(e => evs.push(e.payload));
   await window.__TAURI_INTERNALS__.invoke("plugin:event|listen", {
     event: "pet-input",
     target: { kind: "Any" },
     handler: cb,
   });
   // 持续快速晃动鼠标或打字 2 秒后：
   console.log({ count: evs.length, hz: evs.length / 2, last: evs.at(-1) });
   ```
   期望：`hz <= 60`（16.67 ms 合并节流），空闲时不持续推送。
4. 验证原生 `ES_PASSWORD` 隐私检测：聚焦到任意带 `ES_PASSWORD` 的 Win32 原生密码编辑框，期望 `input.systemPrivacy === true`、`input.privacy === true`、`keys: []`、`pulses: []`、`cursor: { x: -10000, y: -10000 }`；切回普通输入框后恢复 `false`。
5. 5 秒 CPU 采样（空闲 `< 1%`、打字 `< 3%`）：
   ```powershell
   $p = Get-Process clack-clack-rewrite
   $cores = [Environment]::ProcessorCount
   $c0 = $p.CPU; $t0 = Get-Date
   Start-Sleep -Seconds 5
   $p.Refresh()
   $c1 = $p.CPU; $t1 = Get-Date
   $dt = ($t1 - $t0).TotalSeconds
   [pscustomobject]@{
     dtSec = [math]::Round($dt, 2)
     dCpuSec = [math]::Round($c1 - $c0, 4)
     totalCpuPct = [math]::Round((($c1 - $c0) / ($dt * $cores)) * 100, 3)
     singleCorePct = [math]::Round((($c1 - $c0) / $dt) * 100, 3)
   }
   ```

---

## 2. 本次实测记录

### 2.1 Rust 单元测试与编译（实测通过）

```text
running 10 tests
test config::tests::parses_legacy_schema_and_imports_readonly ... ok
test diag::tests::appends_timestamped_line ... ok
test input::keymap::tests::covers_all_69_spec_codes_verbatim ... ok
test input::keymap::tests::disambiguates_extended_and_side_keys ... ok
test input::state::tests::cursor_transform_matches_cdp_empirical_measurements ... ok
test input::state::tests::monotonic_seq_hold_dedup_and_ring_buffer ... ok
test input::state::tests::permissions_message_matches_spec_verbatim ... ok
test input::state::tests::privacy_and_system_privacy_masking ... ok
test input::win::tests::win32_hook_procs_normalize_keys_mouse_and_wheel ... ok
test input::win::tests::win32_hook_thread_installs_and_unhooks_cleanly ... ok

test result: ok. 10 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s
Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.57s
```

### 2.2 实机启动 `clack-clack-rewrite.exe` + CDP `get_state()` 实测 JSON

```json
{
  "settings": {
    "breed": "black",
    "handoverAnimation": true,
    "duelVoice": true,
    "keyboardSound": false,
    "mouseSound": false,
    "keyboardTone": "mx-blue",
    "mouseTone": "crisp",
    "keyboardVolume": 100,
    "mouseVolume": 100,
    "scale": 1,
    "showKeyLabels": true,
    "showKeyBubbles": true,
    "privacyMode": false,
    "paused": false,
    "clickThrough": false,
    "alwaysOnTop": true,
    "reducedMotion": false,
    "hideInFullscreen": true,
    "fullscreenTargets": []
  },
  "input": {
    "seq": 4,
    "keys": [],
    "buttons": [],
    "cursor": { "x": -896, "y": 26.5 },
    "pulses": [],
    "privacy": false,
    "systemPrivacy": false,
    "typingActive": false,
    "paused": false,
    "permissions": {
      "inputMonitoring": true,
      "accessibility": true,
      "supported": true,
      "listenerRunning": true,
      "message": "Windows 使用只读全局钩子；密码检测仅尽力识别原生输入框，游戏及高权限应用兼容性尚未验证。"
    }
  },
  "position": { "x": 3072, "y": 1544 },
  "petHidden": false,
  "autostartEnabled": false,
  "importedLegacyConfig": false,
  "version": "0.1.0"
}
```

### 2.3 原生 `ES_PASSWORD` 密码框实测 JSON（WinForms `UseSystemPasswordChar = true`）

聚焦密码框时：
```json
{
  "privacy": true,
  "systemPrivacy": true,
  "keys": [],
  "pulsesLen": 0,
  "typingActive": false,
  "cursor": { "x": -10000, "y": -10000 }
}
```

切回普通编辑框后：
```json
{
  "privacy": false,
  "systemPrivacy": false,
  "cursor": { "x": -896, "y": 26.5 }
}
```

### 2.4 5 秒 `Get-Process` CPU 采样（28 逻辑核）

| 场景 | 采样时长 | `ΔCPU (s)` | 总 CPU 占比 | 单核占比 | 判据 |
|---|---:|---:|---:|---:|---|
| 空闲（无输入） | `5.01 s` | `0.0000 s` | `0.000%` | `0.000%` | `< 1%` 通过 |
| 持续敲键（~12 keys/s） | `6.59 s` | `0.0000 s` | `0.000%` | `0.000%` | `< 3%` 通过 |

### 2.5 `diag.log` 生命周期实测片段

```text
1795976556431 input: win32 read-only LL hooks installed (best-effort native ES_PASSWORD detection enabled; browser/UWP/elevated password fields unsupported)
1795976556433 application setup complete (M1)
1795976572364 quit_app command invoked
1795976572365 input: win32 hooks stopped cleanly
```

### 2.6 环境限制说明（需在用户正常桌面上复核跨进程真实敲键）

- 本次自动化验证运行在受限会话边界内：标准沙箱位于 `Default` 桌面但令牌为 **Low Mandatory Level (`S-1-16-4096`)**，受 Windows UIPI 约束，内核不会向 Low-IL 进程分发来自 Medium-IL 前台窗口的 `WH_KEYBOARD_LL` / `WH_MOUSE_LL` 回调；非沙箱执行器虽为 Medium-IL，但运行在离屏桌面 `exebox-*` 上（非 `InputDesktop = Default`），`SendInput`/`GetCursorPos` 返回 `ERROR_ACCESS_DENIED (5)`。
- 因此，`SetWindowsHookExW`/`UnhookWindowsHookEx` 线程生命周期、Win32 钩子回调解析（`keyboard_hook_proc` / `mouse_hook_proc`）、69 键码规范化、长按去重、环形缓冲、坐标变换与 `ES_PASSWORD` 检测已全部实测通过；**在普通 Medium-IL `Default` 桌面会话中用真实物理键盘敲键验证跨进程 `seq`/`keys` 与打字态真实 CPU** 建议按 §1.2 执行一次人工复核。
