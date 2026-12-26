<!-- Release-notes skeleton. Entries accumulate in ./Changelog.md as PRs land;
     before publishing a release, distill them:
     - user-visible changes only — no dev tooling, CI fixes, or refactors whose
       effect is already covered by another entry
     - describe outcomes, not internals: no internal module names, IPC or
       protocol details, or implementation mechanics — write what the user
       observes, not how the code achieves it
     - one line per theme: merge entries that share a root cause
     - each entry fits a single readable line (about 60 CJK characters); if it
       overflows, it is packing multiple themes or detail that belongs in the
       linked issue/PR — split it or drop the detail
     - line grammar: open with a verb (修复/新增/优化), with the platform
       first (Windows/macOS/Linux) when the change is platform-specific;
       merge sub-symptoms as 主题：症状、症状; full-width punctuation,
       「」 for UI labels, backticks for config keys and commands
     - platform entries sit under their platform heading (bold, emoji
       prefixed, ordered Windows/macOS/Linux, combined for pairs like
       macOS/Linux) at the end of their section;
       scripts-workflow/group_platforms.sh regroups, --check verifies
     HTML comments are stripped by the update dialog's sanitizer and hidden on
     GitHub, so they never reach users. -->
## v2.6.0

<details>
<summary><strong> 🐞 修复问题 </strong></summary>

- 修复检测更新后又发布新版时，应用内更新失败
- 修复全局模式默认停在 `DIRECT` 或 `REJECT` 导致流量未经代理，现自动切换到第一个策略组
- 修复窗口关闭、静默启动或轻量模式下连接中断后不会自动重连
- 修复托盘图标、托盘菜单与窗口状态颜色不一致，窗口不再误显示橙色
- 修复设置中下拉框与对话框内容被截断，如「日志等级」
- 修复「网站」中为 YouTube、Instagram 等选择的连接只作用于主域名，视频与图片仍按浏览器自身的选择走
- 修复获取自有服务器备用入口时毫无反应：现在就在按钮旁显示进行中、已保存或失败原因
- 修复连接成功后旧的红色错误仍停留在开关下方
- 修复「修复」按钮点击后不显示进度与结果

**🍎 macOS**

- 修复 macOS 未连接 Tailscale 时，为程序选择自有服务器后无法开启
- 修复 macOS 更新 G Verge 时连接中断数秒，程序可能在此期间绕过 VPN
- 修复 macOS TUN 模式下原有 DNS 被清除、关闭后 DNS 未恢复及联网后设置未生效
- 修复 macOS 断网时误报代理已回退直连，恢复联网后自动重试系统代理
- 修复 macOS 其他应用全屏时点击托盘图标不弹出菜单
- 修复 macOS 托盘图标一旦被隐藏，重启应用后也不再出现；按住 ⌘ 拖出菜单栏可移除图标，重新打开应用即恢复
- 修复 macOS 开启 iCloud 专用代理（隐藏 IP 地址）时 Safari 不遵循「网站」中的选择，打开缓慢或无法打开
- macOS 新增提示：其他 VPN（如 Happ）占用全部网络时，指出应关闭的程序

</details>

<details>
<summary><strong> ✨ 新增功能 </strong></summary>

- 新增托盘图标的牛仔按颜色显示状态：灰色关闭、绿色运行、橙色重连中、红色连接失败，窗口关闭时同样更新
- 新增「网站」页的网站列表：一次粘贴多个网址或链接，整组共用一个连接并可一键切换
- 新增「俄罗斯网站直连」列表的查看、搜索与编辑，可添加或移除网站
- 新增自有服务器的连接方式：先 Tailscale 后互联网、仅 Tailscale、仅互联网或经由其他 VPN，登录数据经 Tailscale 自动获取
- 新增开启后退出、强制结束或崩溃应用时连接保持，重启电脑后自动恢复，再次打开应用不中断连接
- 新增应用关闭时的连接检查：内核卡住或切换网络后，在后台静默打开应用自动修复
- 新增「程序」页的「Claude 整体」：Claude 应用、Cowork、Claude Code 与 Anthropic 网站统一走所选连接，连接不可用时不会改走直连
- 新增「程序」页的「ChatGPT 与 Codex 整体」：ChatGPT、Codex、ChatGPT Atlas 与 OpenAI 网站统一走所选连接，与 Claude 的选择互不影响

**🍎 macOS**

- macOS 新增「Claude 整体」中的「Claude 仅经 G Verge」开关：G Verge 关闭、崩溃或尚未启动时，Mac 也不会直连 Anthropic，并同时设置 Claude Code，Mac 密码只需输入一次
- macOS 新增「ChatGPT 与 Codex 仅经 G Verge」开关：G Verge 关闭、崩溃或尚未启动时，Mac 不会直连 OpenAI，默认关闭

</details>

<details>
<summary><strong> 🚀 优化改进 </strong></summary>

- 优化全局模式代理列表：仅显示 `GLOBAL` 节点，选中其中的策略组时才显示该组
- 优化托盘菜单：只保留状态、「开启/关闭」、出错时「重新连接」、「打开」、有新版本时「更新」和「退出」
- 优化「关闭」：确认连接真正断开后才显示已关闭，内核无响应时自动重启内核，仍无效时经系统授权移除服务
- 优化托盘图标点击：左键打开托盘菜单，右键直接开启或关闭，移除「托盘点击事件」设置
- 优化「程序」之外的域名查询（TXT、MX、SRV 等）：经所选 VPN 发出，不再直连
- 优化自有服务器的添加与删除：移至「我的 VPN」页，远程电脑页的说明改为通俗文字

**🍎 macOS**

- 优化 macOS TUN 模式的系统 DNS，增加阿里和 Cloudflare 地址

</details>
