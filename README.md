# XMUFD增强版（XMUFD Enhanced）

> 本项目基于 [KrsMt-0113/XMUFD](https://github.com/KrsMt-0113/XMUFD)修改。
> **原作者：[@KrsMt-0113](https://github.com/KrsMt-0113)，原仓库：<https://github.com/KrsMt-0113/XMUFD>。**
> 这是原项目的修改版，仅供学习使用。本仓库沿用原项目的 **MIT License**，完整条款及原始版权声明见 [LICENSE](LICENSE)。

厦门大学数字化教学平台的浏览器扩展：在课程学习活动页检测参考资料，并在页面内显示下载按钮。

当前版本 **2.4.0**，支持桌面版 Edge / Chrome，并提供 macOS Safari的实验性适配。

## 本增强版改了什么

- **优先下载平台原件**：不再把平台生成的 PDF预览件当作 PPT等文档本身下载，而是通过上传文件 ID获取原件。
- **通用原件入口**：使用 `GET /api/uploads/{uploadId}/blob`，不是只对 `.ppt`生效。已实测原生 `.ppt`、`.pptx`、`.docx`、`.xlsx`和 `.pdf`。
- **不被下载标记提前拦住**：即使附件返回 `allow_download: false`，也先尝试原件；原件取不到时，文档类附件继续尝试 PDF预览。最终结果以平台对请求的实际响应为准。
- **有边界的回退**：仅在文档类附件的原件入口不可用时回退到平台的 PDF预览，保存名明确为 `.pdf`并告知用户；非文档不会调用文档预览接口。
- **已下载识别**：Edge / Chrome中，成功下载过的文件显示“已下载”徽标，按钮变成“重新下载”，顶部会统计已下载数量。旧版本已成功下载的文件也会按浏览器的成功下载记录匹配。
- **Safari适配**：Safari没有 Chrome的下载管理 API，扩展改用 Safari自己的下载器，界面只把记录标记为“已发起”、按钮显示“再次下载”，不会误报“已下载”。这是实验性适配，尚未在真实 macOS / Safari中验证，详见 [Safari适配说明](docs/safari.md)。
- **更清楚的状态**：批量下载显示成功、失败和 PDF回退的数量，不再把“已发起”误报为“已完成”。
- 补全了文件名转义，并增加后台下载路由和 Safari打包的自动化测试。

详细接口依据、验证数据、权限边界和改动说明见 [原件下载研究](docs/native-download.md)。

## 安装

### Edge / Chrome

1. 打开 [Releases](https://github.com/Rylin512/XMUFD-Enhanced/releases/latest)，下载 **XMUFD-Enhanced-v2.4.0.zip**（文件名带 `-safari`的是 Safari版，不要混用）。也可以克隆本仓库，直接使用仓库根目录。
2. 如果下载的是 ZIP，请完整解压到一个以后不会删除的文件夹；如果使用仓库，确认根目录直接有 `manifest.json`。
3. 打开 `edge://extensions`（Edge）或 `chrome://extensions`（Chrome），开启“开发人员模式”。
4. Edge选择“加载解压缩的扩展”、Chrome选择“加载已解压的扩展程序”，选中 `manifest.json`所在的目录。
5. 访问 `https://lnt.xmu.edu.cn/`，登录后进入带附件的学习活动页；页面已有更新前的标签页时请刷新。

如果已经安装过旧版本：在扩展管理页点击该扩展的“重新加载”，并刷新课程页面。当前版本号为 **2.4.0**。

### Safari（macOS，实验性）

**需要桌面版 macOS Safari18.4或更新版本。**适合临时试用；Safari会在24小时后或退出时移除临时扩展。需要长期使用或分发，请按 [Safari适配说明](docs/safari.md)用 Mac上的 Xcode打包成应用。

1. 从 [Releases](https://github.com/Rylin512/XMUFD-Enhanced/releases/latest)下载 **XMUFD-Enhanced-v2.4.0-safari.zip**并完整解压，确认解压出的目录直接含 `manifest.json`和 `background.js`。不要拿 Edge / Chrome包给 Safari用。
2. 在 Safari菜单中选择 **Safari >设置…**。打开 **高级**中的“显示网页开发者功能”（不同版本文字可能略有不同），再进入 **开发者**。
3. 点击 **“添加临时扩展…”（Add Temporary Extension…）**，按提示完成本机验证。若没有这个按钮，通常是 Safari版本过旧或尚未打开开发者功能。
4. 选择第1步中含 `manifest.json`的目录（Safari18.4+也可直接选择这个 Safari ZIP）。成功后会切到 **扩展**页并在“临时”下列出 **XMUFD Inline2.4.0**；确认扩展已启用，并在网站权限中允许它用于 `lnt.xmu.edu.cn`。
5. 登录 `https://lnt.xmu.edu.cn/`并打开有附件的学习活动页；如果页面已经打开，请刷新一次。

Safari中按钮的“已发起/再次下载”只表示扩展把平台链接交给了 Safari的下载器。请到 Safari的下载列表确认文件是否真正下载成功。Safari临时安装和 Xcode长期安装的完整步骤、限制见 [Safari适配说明](docs/safari.md)。

## 使用与已知限制

- 只读取当前学习活动页的附件列表，不会扫描整门课程，也不会修改成绩。
- 原件下载依赖平台返回的上传文件 ID、登录会话和服务器实际响应。活动列表、附件引用等不同接口的 `allow_download`值可能不一致；扩展不据此提前拒绝。即使元数据为 `false`，仍会先尝试原件；文档取不到原件时再尝试 PDF预览。是否返回由服务端的实际响应决定。
- 文档原件取不到时，只有在标记为 `document`的附件上才可能改为下载 PDF预览。图片、音视频等非文档类型没有这种回退。
- 当前真实样例只覆盖文档类附件（PPT、PPTX、DOCX、XLSX、PDF）。图片、音视频、SCORM、旧 `.doc`/`.xls`等没有做真实下载验证；代码使用通用上传入口，不按扩展名逐个写分支，但不能据此保证平台的每个上传类型都会返回可直接下载的原件。
- 平台接口属于实现细节，学校改版后可能改动。请不要把课程附件、登录 Cookie或带签名的临时下载链接提交到公共仓库。
- Edge / Chrome中的“已下载”依据扩展保存的成功状态和 Chrome/Edge下载记录，不代表检查磁盘文件现在是否存在；旧版本已成功下载的文件会按浏览器下载记录匹配。重新下载会发起新请求，并按浏览器规则保存新的副本。保存对话框被取消或首次下载失败时不会标成已下载。
- Safari没有可供扩展读取的下载记录和完成事件，因此只能区分“未发起”和“已发起”；不能显示可靠的“已下载/重新下载”。Safari中“已发起”只保存在扩展自己的存储里，重新加载扩展后仍可看到，清除扩展数据或卸载后会丢失；它不证明文件已写入磁盘。Safari中不支持图片等非文档的文档预览回退，这与 Edge / Chrome一致。临时安装也不适合长期使用。
- Safari适配件尚未在真实 Mac / Safari上运行验证。本仓库的自动化和构建测试在 Windows上完成，验证范围和依据见 [Safari适配说明](docs/safari.md)。

## 开发与测试

```sh
node --check background.js
node --check content.js
node --test tests/background.test.cjs tests/build.test.mjs
node scripts/build.mjs
```

最后一条命令不需要安装依赖，会生成：

- `dist/chrome/`和 `dist/XMUFD-Enhanced-v2.4.0.zip`：给 Edge / Chrome的可加载目录和 ZIP。
- `dist/safari/`和 `dist/XMUFD-Enhanced-v2.4.0-safari.zip`：给 macOS Safari的目录和 ZIP，清单中不含不受支持的 `downloads`权限。

后台测试使用假的 Chrome / Safari API，覆盖了以下情况：五种文档优先走原件入口；`allow_download: false`仍先尝试原件，文档在必要时回退 PDF；非文档不回退；浏览器下载 API报错不被误判为“不支持原件”；下载完成、失败、错过完成事件、重新下载和旧下载记录识别。Safari测试还覆盖了没有 `downloads` API时的后台标签页交付、文档的 PDF回退、失败不记录、状态重启后保留，以及“已发起”绝不当作“已下载”。构建测试核对两种清单、打包文件、ZIP结构和可重复的校验和。

## 致谢与许可

- 原项目：[KrsMt-0113/XMUFD](https://github.com/KrsMt-0113/XMUFD)
- 原作者：KrsMt-0113（原 [LICENSE](LICENSE)中署名为 `KrsMt.`）
- 许可证：[MIT License](LICENSE)，与原仓库一致；原始版权声明已保留。

> *免责声明：本工具及原项目仅供学习交流，不鼓励任何不正当盈利行为；不当使用造成的后果自负。*
