import { useEffect, useRef, useState } from 'react';

const uid = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
const initial = { title: '共同清单', tasks: [] };

function Checklist({ api, id }) {
  const [value, setValue] = useState(initial);
  const [status, setStatus] = useState('连接中…');
  const [connected, setConnected] = useState(false);
  const doc = useRef(null);
  const surface = useRef(null);
  useEffect(() => {
    const channel = api.join(id, 'list');
    const sync = doc.current = channel.sync({
      documentId: 'tasks',
      mode: 'managed',
      fields: ['title'],
      collections: { tasks: 'id' },
      initial,
      onChange: setValue,
      onStatus(state) { setStatus(state === 'saved' ? '已保存' : '正在同步'); },
      onError(error) { setStatus(error.message); },
    });
    sync.ready.then(() => {
      if (doc.current !== sync) return;
      setConnected(true);
      setStatus('已连接');
      channel.setCursors(surface.current);
    }).catch(() => {});
    return () => {
      doc.current = null;
      sync.flush().catch(console.error).finally(channel.leave);
    };
  }, [api, id]);

  function update(next) {
    setValue(next);
    doc.current.update(next);
  }

  return <section ref={surface} style={{ padding: 24, minHeight: 320 }}>
    <p role="status">{status}</p>
    <fieldset disabled={!connected}>
      <legend>协同清单</legend>
      <input aria-label="标题" value={value.title} onChange={e => update({ ...value, title: e.target.value })}/>
      <button onClick={() => update({ ...value, tasks: [...value.tasks, { id: uid(), text: '', done: false }] })}>添加任务</button>
      {value.tasks.map(task => {
        const change = patch => update({ ...value, tasks: value.tasks.map(t => t.id === task.id ? { ...t, ...patch } : t) });
        return <div key={task.id}>
          <input aria-label="已完成" type="checkbox" checked={task.done} onChange={e => change({ done: e.target.checked })}/>
          <input aria-label="任务" value={task.text} onChange={e => change({ text: e.target.value })}/>
          <button onClick={() => update({ ...value, tasks: value.tasks.filter(t => t.id !== task.id) })}>删除</button>
        </div>;
      })}
    </fieldset>
  </section>;
}

export default function App() {
  const api = window.AgentSpaces?.collaboration;
  const [id, setId] = useState();
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!api || id) return;
    let live = true;
    async function load() {
      if (id === undefined) {
        const requested = new URLSearchParams(location.search).get('boardId');
        const joined = await api.projects();
        const target = requested && joined.includes(requested) ? requested : joined[0];
        if (live) setId(target ?? null);
        return;
      }
      const users = await api.users();
      if (live) setUsers(users);
    }
    load().catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, id]);
  if (!api) return <p>请登录并在应用设置中允许协同。</p>;
  if (id === undefined) return <p role="status">{error || '正在查询协同项目…'}</p>;
  if (id) return <>
    <button onClick={() => setId(null)}>新建其他清单</button>
    <Checklist api={api} id={id}/>
  </>;
  return <form style={{ padding: 24 }} onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const projectId = uid();
    try {
      const userIds = new FormData(e.currentTarget).getAll('user');
      await api.create({ projectId, title: initial.title, userIds });
      const url = new URL(location.href);
      url.searchParams.set('boardId', projectId);
      history.replaceState(history.state, '', url);
      setBusy(false);
      setId(projectId);
    } catch (e) { setError(e.message); setBusy(false); }
  }}>
    <h2>选择协作成员</h2>
    {!users.length && <p>请先把应用分享给另一账号。</p>}
    {users.map(u => <label key={u.id}><input type="checkbox" name="user" value={u.id}/>{u.name} ({u.id})</label>)}
    <button disabled={busy || !users.length}>新建清单</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
