# 批量上传文件

在 miniapp 里调用 `window.AgentSpaces.uploadFilesToPublic(urls)`，返回 `Promise<string[]>`。传入服务器可读的文件路径或 HTTP(S) 地址，返回顺序与输入一致。浏览器的 blob 和 data 地址需先保存为服务器文件。

```js
const images = await window.AgentSpaces.uploadFilesToPublic([file.uploadedPath, remoteUrl]);
const input = { images, imageSource: 'public', model, prompt };
```

清单需启用插件 `@flow-spaces/builtin` 及工作流 `c6730a9e-4ca1-43c7-a46d-121c7b55df7d`。调用会将文件转存到公网，已有 HTTP(S) 地址也会转存。未配置独立插件参数时沿用工作流默认配置。

上传失败、返回数量不符或地址格式无效时抛出错误。调用方应停止后续生成。上传任务的事件带有 `meta.kind === 'publicUpload'`，请勿将其写入生成历史。
