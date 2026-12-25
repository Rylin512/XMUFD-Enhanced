# XMUFD原件下载研究（v2.2.0）

研究时间：2026-12-26。数据来自当前已登录的厦门大学数字化教学平台会话，以及实际安装的 XMUFD扩展。报告中的 token、签名和临时下载地址均不写死，也不随代码分发。

## 一句话结论

**`/api/uploads/{uploadId}/blob`是上传级别的原件接口，不是 PPT专用接口。** Word、PPT、PPTX、Excel、PDF都可以沿用同一套“上传 ID → /blob →签名原件地址”的流程；不必经过 WPS，也不应把预览转换件或重命名后的 PDF当作原件。真正决定能否下载的是平台对当前账号和具体附件的权限。

## 1.链路

1. 内容脚本从课程活动 URL的 hash取出活动 ID，请求 `GET /api/activities/{activityId}/upload_references`。
2. 返回的每条引用里有两个 ID：`reference.id`是引用 ID；`upload.id`才是上传文件 ID。`upload`还带 `name`、`size`、`type`、`status`和该引用的 `allow_download`。
3. 内容脚本把 `reference.id`、`upload.id`、原始文件名、`upload.type`和 `upload.allow_download`发给后台。
4. 后台优先探测 `GET /api/uploads/{uploadId}/blob`。平台返回重定向后，把这个入口 URL交给 `chrome.downloads.download`；Chrome会跟随到最终签名地址并下载原始字节。
5. 文档类附件仅在**原件请求没有得到可用响应**时，才尝试平台文档预览接口并把结果明确保存为 `.pdf`；这属于兼容回退，不是原件。

```text
GET /api/uploads/{uploadId}/blob
 →302 https://c-media.xmu.edu.cn/download/file/{key}?timestamp=...&token=...
 →原始文件字节
```

`uploadId`是 `/api/uploads/5471679`这类元数据里的 `id`，不是 `9228594`这类引用 ID，也不是文件名 hash。把引用 ID当成上传 ID传递时，原件入口会返回403。

## 2.不同格式的实际验证

都是在原来的大学物理、离散数学、毛泽东思想和中国特色社会主义理论体系概论等已选课程中取到的真实附件，再用实际安装的扩展下载。尺寸与接口的 `upload.size`一致。

|格式 |课程 /活动 |引用 ID /上传 ID |原件大小 |下载结果 |
|---|---|---|---:|---|
| `.ppt` |105761 /950379 |9228594 /5471679 |4,138,496 B |原生旧版 PPT |
| `.pptx` |105743 /989805 |9451971 /14926272 |3,123,651 B |原生 OOXML PPTX |
| `.docx` |109376 /972966 |9283212 /1898032 |14,558 B |原生 OOXML Word |
| `.xlsx` |105761 /1042551 |11315535 /17710572 |13,373 B |原生 OOXML Excel |
| `.pdf` |105761 /950382 |9228624 /5462232 |443,900 B |原生 PDF |

核对方法如下：

- 三个 Office新格式下载后都是有效的 ZIP/OOXML包，包内 CRC校验通过。DOCX内有 `word/document.xml`，PPTX内有 `ppt/presentation.xml`，XLSX内有 `xl/workbook.xml`。它们不是 PDF换了扩展名。
- 下载记录给出的 MIME分别为 `application/vnd.openxmlformats-officedocument.wordprocessingml.document`、`...presentationml.presentation`、`...spreadsheetml.sheet`；旧 PPT为 `application/vnd.ms-powerpoint`。
- PDF下载以 `%PDF-1.5`开头，结尾有 `%%EOF`，MIME为 `application/pdf`。
- 同一个 PPT的旧 PDF预览件为2,123,656 B，而 `/blob`原件为4,138,496 B。原件下载记录的 URL链为 `/api/uploads/5471679/blob → /download/file/{key}`；旧 PDF记录直接指到 `/download/processed/{key}.pdf`。
- 对 DOCX、PPTX、XLSX和 PPT调旧预览 URL时，平台返回的仍是 `.../download/processed/{key}.pdf`；走 `/blob`则回到 `.../download/file/{key}`。所以问题不是导出参数，而是原来调用错了接口、用错了 ID。

`preview=true`改成 `false`或省略，也不能把旧预览接口变成原件。它是平台文档转换/预览通道，不是原件通道。WPS的 `/weboffice/office/p/{uploadId}`更只是渲染界面，不是文件资源本身。

## 3.调查范围与边界

在这4门课程的69个活动中，找到38个带附件的活动；对它们逐页调用 `upload_references`，一共看到80条附件引用（同文件多次挂载会重复计数）：

|实际看到的格式 |引用数 |状态 |
|---|---:|---|
| `.ppt` |45 |全部 ready |
| `.pptx` |11 |全部 ready |
| `.docx` |6 |全部 ready |
| `.pdf` |17 |全部 ready |
| `.xlsx` |1 |全部 ready |

这批附件的 `upload.type`都是 `document`，且 `upload_references`中每条的 `allow_download`都为 `true`。这说明当前扩展所处理的“学习活动参考资料”覆盖的是文档类附件；不是对所有平台功能的大样本。公告配图、论坛图片、视频、音频、SCORM包、作业提交文件、题库附件等没有出现在这80条引用中，**未对它们做真实下载验证**。

代码层面 `/blob`是按上传 ID工作的通用资源入口，前端中图片、视频、音频、普通上传也使用上传资源或同一个 `/uploads/{id}/blob`路径。因此非文档上传原则上可复用原件入口，尤其不能为了“补一个格式”而逐个写 MIME分支。但存在以下限制：

- 仅对接口返回了可访问的上传 ID，且当前账号被允许下载的原件有效。平台可能对视频转码、分片、DRM或第三方资源返回特殊结构，不能保证所有类型都直接给一个 `/blob`文件。
- 只有文档才有文档预览的回退。图片、音视频等没有拿到原件时应明确失败，不能把文档预览接口的结果当原件。
- 旧的 `.doc`、`.xls`等二进制 Office格式以及 WPS文档没有在这批课程中出现，未实测；如果平台给出同样的上传 ID与 `/blob`支持，代码不需要新增格式分支，但应另行取样验证。
- 登录态和授权仍由平台控制。扩展不绕过 `allow_download === false`，也不会破解加密文件或第三方受限资源。
- 扩展只检测活动参考附件；不会把课程目录中所有课程/作业/资源库自动扫描并变成下载入口。

## 4. v2.1暴露的问题与 v2.2修正

v2.1已经确认普通文档能走通 `/blob`，但没有充分利用上传类型和权限字段。本轮修正：

1. **禁止绕过拒绝状态。** v2.1在 `allowDownload === false`时会跳过原件分支，却继续落到旧 PDF预览分支；这在逻辑上仍发送了请求。v2.2在入口直接拒绝 `allow_download === false`，不再请求原件或预览。最终权限仍由服务端判断。
2. **传递并使用 `upload.type`。**内容脚本保留 `upload.type`，后台用它限制回退范围；非文档或未知类型不再调用 `document/.../url`。旧页面缺少该字段时仅保留对旧文档行为的兼容。
3. **PDF转换回退明确用 `.pdf`文件名。**旧回退把原 `.docx/.pptx`名字交给一个 PDF URL，可能出现扩展名与内容不一致；v2.2把回退保存名改成 `.pdf`，页面同时标记“已开始（PDF预览）”。
4. **批量状态不再一律成功。**原先“下载全部”收到任何响应都累加并最后显示“全部完成”。现在区分成功响应和失败响应，汇总显示“已发起 N/M、X个为 PDF预览、失败 Y”；单文件也改称“已开始”，因为 `chrome.downloads.download`返回时只代表任务已创建，不保证磁盘写入已完成。
5. 补齐少量页面转义（双引号、单引号），避免文件名属性破坏 HTML。版本号升至 **2.2.0**，README更新说明。

下载完成状态的精确跟踪（`downloads.onChanged`、取消/失败重试）仍是后续可选改进；本次没有把它伪装成“已下载完成”。

## 5.验证结果

- 已在 Edge中加载 XMUFD Inline **2.2.0**解压扩展，刷新课程页后确认内容脚本正常加载。
- `node --test tests/background.test.cjs`：**12项全部通过**。测试使用假的 Chrome/fetch对象，校验五种文档都优先 `/blob`、非文档原件失败时不调用文档预览、`allow_download === false`不发送请求、浏览器下载 API报错不伪装成 PDF回退、旧页面兼容等。
- 在真实已登录 Edge中，用 `downloads.download`实际通过 `/blob`下载了 PPT、PPTX、XLSX、PDF，大小和二进制签名都正确；对 DOCX在 v2.2的 Word页面上点击扩展按钮，后台记录请求 `/api/uploads/1898032/blob`，下载结果 `state=complete`、14,558 B、OOXML Word MIME。
- 刷新并开启 Word、Excel、PPTX对应活动后，v2.2页面分别能检测到 DOCX、XLSX、PPTX文件并显示扩展面板。原大学物理页面刷新后10个文件均在，但原始活动与附件 API权限字段有差异，需以 `upload_references`的附件级响应为准。
- 实测下载了 `.docx`、`.pptx`、`.xlsx`、`.ppt`和 `.pdf`原件样例并检查了二进制格式；课程附件不随仓库分发。其他上传类型未覆盖时应保留上面的边界说明。
