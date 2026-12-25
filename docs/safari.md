# Safari适配说明（v2.4.0）

**状态：实验性源码适配与可加载的 Safari安装包已准备；尚未在真实的 macOS / Safari中运行验证。**本文区分“代码已经处理了什么”和“还需要在 Mac上确认什么”，不要把 Windows上的模拟测试当作 Safari真机结论。

## 1.为什么原来的代码不能直接在 Safari运行

核心下载功能依赖 `chrome.downloads`：

- `chrome.downloads.download()`创建下载并返回任务 ID；
- `chrome.downloads.onChanged`监听成功、失败、中断；
- `chrome.downloads.search()`补查错过的事件和旧下载记录。

Safari Web Extension支持 `chrome.*`和 `browser.*`命名空间以及 `runtime`、`storage`、`tabs`等API，但 **Safari不实现 `downloads` API**。MDN的兼容数据把 downloads及其方法列为 Safari不支持；Apple的打包工具也会在 Safari清单里把 `downloads`报告为不受支持的键。

旧版 `background.js`在加载时无条件执行 `chrome.downloads.onChanged.addListener(...)`，Safari中 `chrome.downloads`不存在，后台脚本会在注册消息监听前中断。因此仅换一个安装教程是不够的，必须修改下载和状态路径。

依据：

- [MDN：downloads API兼容性](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads)
- [Apple：评估 Safari Web Extension的浏览器兼容性](https://developer.apple.com/documentation/safariservices/assessing-your-safari-web-extension-s-browser-compatibility)
- [Apple：为 Safari打包 Web Extension](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari)
- [Apple：运行 Safari Web Extension](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

## 2.v2.4.0做了什么

### 后台下载路径

1. 后台通过 `globalThis.browser || globalThis.chrome`取得扩展API；Safari用标准 `browser.*`，已有 Chromium继续用原来的 `chrome.*`。
2. `downloads`改为运行时探测，不再在顶层无条件访问 `onChanged`。Safari中不注册下载事件监听，也不请求不支持的 `downloads`权限。
3. **Edge / Chrome保持原行为。**只要 `downloads.download`存在，仍调用它，保存对话框、下载 ID、完成跟踪和旧下载历史识别都保持 v2.3.0的行为。
4. **Safari使用 `tabs.create({ url, active:false })`。**对原件的探测成功（收到200或3xx / `opaqueredirect`）后，把同一个 `/api/uploads/{uploadId}/blob`入口放进后台标签页，让 Safari自己的下载器跟随平台重定向并保存；文档原件不可用时，把预览接口取得的签名 URL交给 Safari。两条路径仍分别标记为 `original`和 `preview`。
5. 如果标签页创建失败或没有返回标签页 ID，会显示失败，不写入“已发起”。非文档原件失败仍不会调用文档预览接口。

`tabs.create`只负责把 URL交给浏览器。扩展无法从 Safari取得这次下载的最终状态、字节数或最终文件名；响应中的 `Content-Disposition`和 Safari的下载设置决定保存名。另存为对话框和隐私/站点设置也可能影响实际保存。不要把它描述成 `downloads.download`等价API。

### 清单与打包

根目录的 `manifest.json`仍为 Edge / Chrome提供，保留 `downloads`和 `storage`权限。`scripts/build.mjs`生成两份独立的包：

|包|清单权限|用途|
|---|---|---|
|`dist/chrome/`、`dist/XMUFD-Enhanced-v2.4.0.zip`|`downloads`、`storage`|Edge / Chrome，可加载的解压目录或 ZIP|
|`dist/safari/`、`dist/XMUFD-Enhanced-v2.4.0-safari.zip`|只有 `storage`|macOS Safari的 `Add Temporary Extension…`或 Xcode打包输入|

两个包使用同一套 `background.js`、`content.js`、`styles.css`和图标，不维护两份业务逻辑；区别在按目标生成的清单。Safari包不渲染工具栏弹窗，也没有额外原生代码。ZIP的根目录直接是 `manifest.json`，UTF-8文件名，符合本仓库的加载和校验测试。

生成命令只需要 Node.js（无需安装 npm依赖）：

```sh
node scripts/build.mjs
```

### 页面状态

|状态|Edge / Chrome|Safari|
|---|---|---|
|从未发起|下载|下载|
|已调用浏览器下载，尚未确认完成|下载中… →已下载 /下载失败|已交给浏览器（原文件 / PDF预览）→已发起，按钮“再次下载”|
|已有成功完成记录|已下载，按钮“重新下载”，顶部统计数量|不可从浏览器确认；不会显示“已下载/重新下载”|
|下载事件丢失|`downloads.search`补齐|没有该API，不适用|
|重启后台脚本|持久化成功状态并核对下载记录|仍显示“已发起”，但仅表示曾交给浏览器|

Safari页面顶部会显示类似 **“已发起 N个（完成状态见浏览器下载列表）”**。按钮的提示也要求用户到 Safari下载列表确认。这是有意的诚实降级：扩展只能保存“已向浏览器发起下载”这件事，不能断言文件已写完。

## 3.在 macOS Safari中安装

### 方式A：临时安装（Safari18.4+，适合试用）

Apple从 Safari18.4开始允许从磁盘临时添加 Web Extension，不必先建 Xcode工程。

1. 从 [Releases](https://github.com/Rylin512/XMUFD-Enhanced/releases/latest)下载 **Safari版** `XMUFD-Enhanced-v2.4.0-safari.zip`并完整解压。确保解压目录根层有 `manifest.json`，以及 `background.js`、`content.js`、`icons/`。
2. 打开 Safari，进入 **Safari >设置…**。
3. 在 **高级**中勾选“显示网页开发者功能”（Safari不同版本文字可能是“显示开发菜单”），随后打开 **开发者**页签。若看不到开发者设置，可参考 Apple的“运行 Safari Web Extension”文档。
4. 点击 **添加临时扩展…（Add Temporary Extension…）**，按系统提示验证。然后选择第1步的文件夹（Safari18.4+也支持直接选该 ZIP）。不要选择 Edge / Chrome的 ZIP：它含 `downloads`权限且不是给 Safari的清单。
5. 合法扩展会在 **扩展**页的“临时”列表出现 **XMUFD Inline**，版本应显示 **2.4.0**。勾选/启用它，并在网站访问设置中允许它用于 `lnt.xmu.edu.cn`。
6. 登录 `https://lnt.xmu.edu.cn/`，打开有参考附件的学习活动页。刷新已经打开的课程页。页面右下的 XMUFD面板出现时应能看到文件列表。
7. 点击“下载”后，若 Safari询问是否允许下载，请按自己的选择确认；展开 Safari的下载列表确认文件是否真正下载完成。扩展中随后只显示“已发起/再次下载”。

Apple的临时扩展会在 **24小时后或退出 Safari时**被移除；重新打开后按同样步骤重新添加。不要把这个试用路径当作长期安装。

### 方式B：用 Xcode打包应用（长期使用/分发时）

Apple要求稳定的 Safari安装包由一个包含扩展的 macOS应用提供。需要 Mac、Xcode和 Apple的打包工具，不能只在 Windows上把 ZIP改名完成。

1. 在 Mac上获取本仓库，确认 `node --version`可用，然后运行：

```sh
node scripts/build.mjs
```

2. 使用 Apple的 Safari Web Extension Packager把 `dist/safari`转换为 macOS工程：

```sh
xcrun safari-web-extension-packager "$PWD/dist/safari" \
 --macos-only --copy-resources --no-open \
 --project-location "$PWD/safari-project"
```

Apple的当前命令行名是 `safari-web-extension-packager`，旧版本 Xcode使用 `safari-web-extension-converter`，功能相同。若第一条命令不存在，可在安装了相应 Xcode组件的 Mac上使用旧名。`--app-name`和 `--bundle-identifier`可通过工具参数指定；生成的工程路径和 Xcode版本有关。

3. 打开生成的 Xcode工程。在目标设置里选择自己的 Apple开发团队和唯一的 Bundle Identifier，确认内嵌扩展的资源和版本，然后按 Xcode提示构建并运行包含应用。应用部署的扩展会出现在 Safari的扩展设置中；在 Safari中启用并允许访问 `lnt.xmu.edu.cn`。
4. 开发阶段的无签名构建需要在 Safari开发者设置允许未签名扩展，且退出 Safari后该设置可能重置。长期分发需要按自己的发布方式签名、公证或走 App Store Connect；本仓库没有预先构建、签名或公证任何 `.app`，也没有发布到 App Store。相关要求和限制以 Apple当前文档为准。

上面的工程输出目录 `safari-project/`已加入 `.gitignore`。Xcode工程、开发证书、签名产物不应提交到本仓库。

## 4.实际验证到了哪一步

### 已执行

- **自动化：36项全部通过**（`node --test tests/background.test.cjs tests/build.test.mjs`）。其中后台33项包括7项 Safari路径：没有 `downloads` API时原件交付后台标签页、文档 PDF预览交付、非文档不回退、标签页创建失败不记录、重启后保留“已发起”、重复交付仍不声称已下载，以及 Chromium路径保持独立。
- **打包：**生成 Chromium和 Safari两份清单与 ZIP。ZIP通过 Python `zipfile`的 CRC检查，逐文件与打包目录字节一致，根目录直接有 `manifest.json`。Safari清单只有 `storage`权限，不含 `downloads`；Chromium清单保留 `downloads`和 `storage`。
- **构建可重复：**相同源码两次构建的两份 ZIP SHA-256一致。
- **Chrome/Edge回归：**在 Windows的实际 Edge中加载2.4.0的 Chromium包，点击 Excel的“重新下载”，出现原生的另存为对话框；保存后得到13,373 B的有效XLSX副本，下载任务完成，页面恢复“已下载/重新下载”。原有大学物理活动仍显示“检测到10个文件 ·已下载3个”，3个“重新下载”和7个“下载”，状态没有因升级丢失。
- **降级路径的真实 Chromium验证（不等同于 Safari真机）：**把生成的 `dist/safari`作为解压扩展临时加载到 Edge，实际探测到 worker中 `typeof chrome.downloads === 'undefined'`、`browser`对象和 `tabs.create`函数存在。打开 Excel学习活动后点击“下载”，页面先显示“已交给浏览器（原文件）”，随后显示“已发起”徽标、顶部“已发起1个（完成状态见浏览器下载列表）”和“再次下载”按钮。扩展存储中的记录为 `state:'browser'`、`via:'browser-tab'`、`completed.length:0`；浏览器实际保存了13,373 B的XLSX，其SHA-256与原样例一致。这证明了降级分支、清单、消息与页面状态在 Chromium下的真实运行；不能证明 Safari的引擎、权限提示或安装流程相同。
- **环境清理：**上面的真实验证副本、历史记录与测试存储记录已删除；原始下载样例仍保留。测试后已把 Edge中安装的扩展恢复为带 `downloads`权限的2.4.0 Chromium包。

### 尚未执行，必须在 Mac上验收

- **没有在 Safari或 macOS WebKit上运行过这个扩展，也没有编译 Xcode工程或验证 Apple签名/公证。**当前制作环境是 Windows，缺少 macOS Safari和 Xcode。
- 需在真实的 Safari上确认：扩展能临时加载且无清单报错；内容脚本能在 `lnt.xmu.edu.cn`运行；`fetch(..., {redirect:'manual'})`在 Safari后台上下文中能识别平台原件；`browser.tabs.create({active:false})`能触发下载且不会抢焦点或留下错误页；关闭/重载扩展后的显示；原文名、PDF预览名及中文文件名是否正确。
- Safari的下载列表/磁盘文件是否成功、是否与扩展“已发起”一致，目前无法由自动化证明。若 Safari因下载设置、隐私策略或平台拒绝而失败，扩展不会自动知道。

真实 Safari验收时应至少覆盖：一份原生文档（如 `.ppt`）、一份 `allow_download:false`但服务器返回原件的文档、一个文档原件失败后的 PDF回退、一份非文档原件失败应报错、取消/阻止下载后的界面提示，以及退出重开 Safari后的临时扩展现状。遇到失败请附课程活动 URL的活动 ID、系统/Safari版本、扩展服务后台日志和 Safari下载列表状态；不要把登录 Cookie或签名下载 URL贴到公共 Issue。

## 5.后续若要在 Safari获得准确“已下载”状态

仅靠 WebExtension API做不到：Safari没有扩展可用的 `downloads`完成事件，后台标签页的关闭或导航完成也不等于磁盘写入成功。要升级到可靠的完成状态，必须另做原生 macOS/iOS伴随应用与 Safari App Extension的消息通道，由原生下载任务报告完成并签名分发。这个方向超出当前纯 WebExtension包的范围，本版本没有提供。
