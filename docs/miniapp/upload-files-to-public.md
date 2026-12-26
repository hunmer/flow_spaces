# 批量上传文件

此操作会将文件转存到公网，包括传入的 HTTP(S) 地址。清单启用 `@flow-spaces/builtin` 和工作流 `c6730a9e-4ca1-43c7-a46d-121c7b55df7d`。浏览器 blob、data 地址先保存为服务器文件。

```js
const images = await window.AgentSpaces.uploadFilesToPublic([file.uploadedPath, remoteUrl])
const input = { images, imageSource: 'public', model, prompt }
```

上传失败应停止生成。过滤 `meta.kind === 'publicUpload'` 的事件，避免写入生成历史。顺序和失败示例见[上传测试](../../apps/web/src/lib/mini-app-upload.test.ts)。
