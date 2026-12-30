import type { HttpClient } from '../client';

export type Account = { id: string | null; username: string | null; displayName: string | null; role: 'guest' | 'user' | 'admin' | 'root' };
type Login = { token: string; user: Account };

export function createAuthApi(http: HttpClient) {
  return {
    login: (password: string, username = 'root'): Promise<Login> =>
      http.post('/api/auth/login', { username, password }, { noAuth: true }),
    register: (username: string, password: string, displayName?: string): Promise<Login> =>
      http.post('/api/auth/register', { username, password, displayName }, { noAuth: true }),
    me: (): Promise<Account> => http.get('/api/auth/me'),
    logout: (): Promise<void> => http.postVoid('/api/auth/logout', {}),
    users: (): Promise<Account[]> => http.get('/api/auth/users'),
    deleteUser: (username: string): Promise<void> =>
      http.delete('/api/auth/users/' + encodeURIComponent(username)),
    setRole: (username: string, role: Exclude<Account['role'], 'guest'>) =>
      http.put('/api/auth/users/' + encodeURIComponent(username), { role }),
  };
}
