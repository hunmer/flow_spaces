# MiniApp 实时协同

[协同清单示例](examples/collaboration/src/index.jsx) 使用宿主托管，包含邀请成员、实时编辑、保存状态和鼠标共享。将 [示例目录](examples/collaboration/) 作为 React MiniApp 导入，用两个有应用访问权的账号打开。甲创建清单并选择乙，乙从收件箱进入。两人分别编辑同一条任务的文字和完成状态，刷新后两项变化都应保留。

## 创建与打开项目

在 [manifest.json](examples/collaboration/manifest.json) 中设置 `requireLogin: true` 和 `allowCollaboration: true`，或在应用设置中开启协同。登录后使用 `window.AgentSpaces.collaboration`。未开启时该属性可能为空。

- 新建时从 `await api.users()` 选出 1 至 100 名已有应用访问权的其他账号。生成稳定且唯一的项目 ID，调用 `await api.create({ projectId, title, userIds })`。创建者自动加入，其他成员收到加入通知。通知链接通过查询参数 `boardId` 传递项目 ID。
- 有项目库的应用应先保存项目，并提供服务 `collaborationProject({ projectId, title }, ctx)`，核实创建者与项目，返回 `true` 后才允许登记。
- `await api.project(projectId)` 返回当前账号的 member、owner。仅创建者还会收到不含自己的 userIds。创建者调用 `await api.updateMembers(projectId, title, userIds)` 替换名单（1 至 100 人），只有新增成员收到邀请。保存项目后再调用，标题须与项目一致。
- 创建者先等待文档 flush，再调用 `await api.close(projectId)` 关闭协同。保留项目、文档及工作区权限，所有成员退出频道。可以再次 create。通过 `room.onRevoked(callback)` 处理移除、关闭或权限失效，回调时文档已销毁，需要由应用接管保存和提示。
- 直接进入应用时调用 `await api.projects()` 获取当前账号参与的有效协同项目 ID 数组，包含自己创建的项目，按首次开启协同的时间倒序排列。已关闭和已被移除的项目不会返回。可优先恢复列表中的上次项目，否则打开第一项。示例清单支持无参数进入，`boardId` 仅用于指定目标。
- 打开时通过 `await api.isMember(projectId)` 判断是否加入。服务端独立检查身份、应用访问权、协同开关及成员资格。原有工作区和素材权限不变。
- 每个页面同时保留一个活动频道，加入其他频道会退出旧频道。组名只隔离鼠标和临时 JSON 消息。文档按应用、项目、文档 ID 隔离，同一项目的不同组和同账号的多台设备可以编辑同一文档。

## 托管文档

下例的 `render` 和 `showError` 由应用实现。等待首次读取成功后再启用编辑。

```js
async function openChecklist(projectId, render, showError) {
  const api = window.AgentSpaces.collaboration
  if (!api || !await api.isMember(projectId)) return
  const room = api.join(projectId, 'editor')
  const initial = { title: '共同清单', tasks: [] }
  const doc = room.sync({
    documentId: 'tasks',
    mode: 'managed',
    initial,
    fields: ['title'],
    collections: { tasks: 'id' },
    conflict: 'overwrite',
    debounce: 350,
    onChange(next) { render(next) },
    onError: showError,
  })
  try {
    render(await doc.ready)
  } catch (error) {
    room.leave()
    throw error
  }
  return {
    edit(next) {
      render(next)
      doc.update(next)
    },
    async close() {
      await doc.flush()
      room.leave()
    },
  }
}
```

托管模式是默认模式。宿主在应用的 SQLite 数据库中保存正文。首次打开时采用首个请求的 `initial`，之后以服务端为准。所有客户端须声明相同的字段及集合。改变结构前需安排数据迁移，或使用新的文档 ID。

| 接口 | 使用方式 |
| --- | --- |
| `room.sync(options)` | 返回文档控制器。一个频道可打开多个不同的 `documentId`，每个 ID 为 1 至 160 个字符。 |
| `doc.ready`、`doc.revision` | 首次读取的 Promise 和当前已确认版本号。 |
| `doc.update(next)` | 仅在本地编辑时传入新的完整 JSON 对象。保留未改动对象的引用，禁止原地修改。默认等待 350 毫秒后合并提交。 |
| `onChange(next, { revision, rebase })` | 远端变更或服务端修正后更新界面。已合并本地待提交修改，勿再次作为本地编辑发送。可对本地撤销、重做快照调用 `rebase(snapshot)`。 |
| `onStatus(status)`、`onError(error)` | 保存状态为 `saving`、`saved`、`failed`。失败时保留编辑并提示用户。 |
| `await doc.flush()` | 立即提交并等待确认。切换项目、导出或主动退出前调用，失败时可拦截切换。 |
| `doc.destroy()`、`room.leave()` | 关闭单个文档或退出整个频道。两者都会停止对应的定时提交，需先等待保存。 |
| `api.rebase(options, before, after)` | 重新打开后台标签时，传入离开前和重新读取的快照。用返回的函数更新本机撤销、重做栈，保留离开期间的远端编辑。 |
| `await api.commit(projectId, options, before, after)` | 一次性提交其他项目的变更，例如编辑后台标签的标题。传入相同的文档 ID、模式与结构，无需切换当前在线频道。 |

## 合并和断线恢复

只同步声明的顶层字段和集合。播放位置、选区、弹窗、撤销栈等应留在本地。使用 JSON 数据，文件保存为 URL 或资源 ID。

- `fields` 中的对象递归按属性合并，普通数组整体覆盖。文本以字段为单位，默认且当前仅支持 `overwrite`。同一字段以服务端最后提交的值为准，不做字符级合并。
- `collections` 声明有序实体数组及 ID 字段。每项必须有唯一且稳定的非空字符串或安全整数 ID。插入、移动按前一项 ID 定位。重复插入相同 ID 会忽略，删除后的旧更新不会恢复实体。
- 客户端计算 `set / insert / update / remove / move` 增量，经 HTTP 串行提交。服务端在事务中合并到最新内容，回读实际变更，提交后才通过 WebSocket 推送。客户端用 `replace` 应用权威快照。每份文档保留最近 128 个写请求的回执标识，用于网络重试去重。
- 收到跳号或大于 24 KiB 的增量通知、重新连线、页面恢复可见时，客户端拉取最新快照并叠加尚未提交的本地编辑。网络失败会退避重试。待提交内容只保存在内存中，离线刷新或强制关闭页面可能丢失。
- 临时消息使用 `room.send(payload, to?)` 和 `room.onMessage(listener)`。鼠标共享默认关闭，在编辑区调用 `room.setCursors(element)`，传入 `null` 暂停。两者均不写入文档。

当窗口大小、分栏比例或滚动位置可能不同时，在控件或区域上添加稳定且唯一的 `data-cursor-anchor`，例如 `<button data-cursor-anchor="play">播放</button>`。鼠标位置会按最近的锚点换算到对方的同名控件内。锚点 ID 最长 160 个字符，会发给同组成员，请勿使用隐私数据。未标记或接收端找不到对应锚点时，沿用整个共享区域的比例坐标。

独立滚动区在实际滚动的元素上声明 `data-cursor-scroll`，例如 `<div data-cursor-scroll="assets" style={{ overflow: 'auto', height: 400 }}>…</div>`。每个滚动区的 ID 须在共享区域内唯一、两端一致，且不超过 160 个字符。滚动时即使鼠标静止也会刷新位置。视区外的鼠标在对应边缘显示姓名和指示线，点击后只滚动这个区域。滚动区内部可继续用 `data-cursor-anchor` 标记卡片，未找到卡片时先按内容宽高比例定位。宿主 `Masonry` 的 `getMeta` 可返回 `cursorAnchor`，把锚点放在一直存在的卡片占位框上，懒加载时同样可定位。

## 接入已有 SQLite 项目库

应用在 `src/services/` 下默认导出 `collaborationAdapter` 时，客户端统一使用 `mode: 'adapter'`。示例假定已创建 `notes(id, body)` 并已保存项目，正文只有标题和卡片。服务端自行校验项目和文档的对应关系及业务约束。

```js
export default {
  collaborationAdapter({ projectId, documentId }, ctx) {
    if (documentId !== 'cards') throw Error('未知文档')
    const db = ctx.db('notes')
    return {
      database: 'notes',
      schema: { fields: ['title'], collections: { cards: 'id' } },
      read() {
        const row = db.get('SELECT body FROM notes WHERE id=?', [projectId])
        if (!row) throw Error('项目不存在')
        return JSON.parse(row.body)
      },
      write(data) {
        if (typeof data.title !== 'string') throw Error('标题格式错误')
        db.run('UPDATE notes SET body=? WHERE id=?', [JSON.stringify(data), projectId])
      },
    }
  },
}
```

`database` 必须与 `ctx.db()` 使用同一库。宿主在该库的 `flow_sync_documents` 表保存版本、结构和回执，正文继续由原表管理。`read`、`write` 必须同步，`write` 无返回值，失败时抛错触发回滚。仅声明的字段会传入 `write`，需自行保留其他业务元数据并同步更新索引或摘要。所有需要实时广播的修改都应经过协同接口，直接写库不会产生推送。

视频分镜 1.93.0 采用此模式，使用 `boardId` 作为项目和文档 ID，按 ID 同步片段、素材和素材设定，在原项目库中修正片段重叠并更新项目摘要。
