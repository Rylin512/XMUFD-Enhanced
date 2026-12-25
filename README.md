# XMUFD增强版（XMUFD Enhanced）

> 本项目基于 [KrsMt-0113/XMUFD](https://github.com/KrsMt-0113/XMUFD)修改。
> **原作者：[@KrsMt-0113](https://github.com/KrsMt-0113)，原仓库：<https://github.com/KrsMt-0113/XMUFD>。**
> 这是原项目的修改版，不是原作者的官方发布。本仓库沿用原项目的 **MIT License**，完整条款及原始版权声明见 [LICENSE](LICENSE)。

厦门大学数字化教学平台的浏览器扩展：在课程学习活动页检测参考资料，并在页面内显示下载按钮。

## 本增强版改了什么

- **优先下载平台原件**：不再把平台生成的 PDF预览件当作 PPT等文档本身下载，而是通过上传文件 ID获取原件。
- **通用原件入口**：使用 `GET /api/uploads/{uploadId}/blob`，不是只对 `.ppt`生效。已实测原生 `.ppt`、`.pptx`、`.docx`、`.xlsx`和 `.pdf`。
- **尊重下载权限**：平台明确不允许下载时直接失败，不绕过权限。
- **有边界的回退**：仅在文档类附件的原件入口不可用时回退到平台的 PDF预览，保存名明确为 `.pdf`并告知用户；非文档不会调用文档预览接口。
- **更清楚的状态**：批量下载显示成功、失败和 PDF回退的数量，不再把“已发起”误报为“已完成”。
- 补全了文件名转义，并增加后台下载路由的自动化测试。

详细接口依据、验证数据、权限边界和改动说明见 [原件下载研究](docs/native-download.md)。

## 安装（Edge / Chrome）

1. 下载或克隆本仓库。
2. 打开 `edge://extensions`（Edge）或 `chrome://extensions`（Chrome），开启“开发人员模式”。
3. 选择“加载解压缩的扩展”，选中本仓库中 `manifest.json`所在的目录。
4. 访问 `https://lnt.xmu.edu.cn/`，登录后进入带附件的学习活动页。

如果已经安装过旧版本：在扩展管理页点击“重新加载”，并刷新课程页面。当前版本号为 **2.2.0**。

## 使用与已知限制

- 只读取当前学习活动页的附件列表，不会扫描整门课程，也不会修改成绩或绕过平台限制。
- 原件下载依赖平台返回的上传文件 ID、登录会话和附件的 `allow_download`权限；被拒绝下载的附件会显示失败。
- 文档原件取不到时，只有在标记为 `document`的附件上才可能改为下载 PDF预览。图片、音视频等非文档类型没有这种回退。
- 当前真实样例只覆盖文档类附件（PPT、PPTX、DOCX、XLSX、PDF）。图片、音视频、SCORM、旧 `.doc`/`.xls`等没有做真实下载验证；代码使用通用上传入口，不按扩展名逐个写分支，但不能据此保证平台的每个上传类型都会返回可直接下载的原件。
- 平台接口属于实现细节，学校改版后可能改动。请不要把课程附件、登录 Cookie或带签名的临时下载链接提交到公共仓库。

## 开发与测试

```sh
node --check background.js
node --check content.js
node --test tests/background.test.cjs
```

后台测试用假的 Chrome / fetch对象覆盖了以下情况：五种文档优先走原件入口；文档回退 PDF；非文档不回退；`allow_download: false`不发送请求；浏览器下载 API报错不被误判为“不支持原件”；旧页面兼容。

## 致谢与许可

- 原项目：[KrsMt-0113/XMUFD](https://github.com/KrsMt-0113/XMUFD)
- 原作者：KrsMt-0113（原 [LICENSE](LICENSE)中署名为 `KrsMt.`）
- 许可证：[MIT License](LICENSE)，与原仓库一致；原始版权声明已保留。

> *免责声明：本工具及原项目仅供学习交流，不鼓励任何不正当盈利行为；不当使用造成的后果自负。*
