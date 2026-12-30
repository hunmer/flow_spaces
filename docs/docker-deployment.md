# Flow Spaces 0.1.3 Docker 部署指南

适用平台为 Linux amd64，需安装 Docker 和支持 `--wait` 的 Docker Compose v2 或更新版本。Windows 请使用 Docker Desktop 的 Linux 容器模式。镜像标签为 `flow-spaces:0.1.3`，应用「关于」页显示独立的服务端版本 `0.4.10`。

## 一键发布到现有 NAS

在 Windows 仓库根目录执行，使用 Node.js 22+、pnpm、Git for Windows、PowerShell 7、系统 tar 和 Docker Desktop。先安装依赖，确认本机已信任 NAS 的 SSH 主机密钥。脚本使用 `admin@192.168.1.200`、`~/flow-spaces` 和现有 Compose 配置。登录密码优先读取进程环境变量 `FLOW_NAS_PASSWORD`，其次读取同名 Windows 用户环境变量。用户环境变量以明文保存，请勿写入仓库或离线包。

```powershell
pnpm release:nas --dry-run
pnpm release:nas
```

预演检查干净的 master、远端历史、Docker 和 NAS 服务。正式发布会同时递增两个补丁版本，提交并推送 master（含尚未推送的本地提交），然后运行契约测试、前后端构建、镜像构建和导出回载。TAR 与离线 ZIP 输出到 `dist/`。

上传后校验 SHA-256 和镜像版本，短暂停服备份配置及两个数据卷到 NAS 项目下的 `backup-before-版本-时间戳/`，再切换镜像并检查健康状态。失败时尝试恢复旧配置和镜像，数据恢复需手动进行。测试或部署失败不会撤销已推送的提交。若 HEAD 仍为脚本创建的发布提交且 NAS 尚未升级，运行 `pnpm release:nas --resume` 可重试同一版本。

## 首次离线安装

解压 ZIP，在包含 `compose.yaml` 的目录打开终端。镜像不含用户数据、密码和代理配置。已安装旧版时请直接看「保留数据升级」。

1. 用 `sha256sum -c SHA256SUMS` 检查文件。PowerShell 可运行 `Get-FileHash .\flow-spaces-0.1.3.tar`，与 `SHA256SUMS` 中的镜像摘要核对。
2. 执行 `docker image load -i flow-spaces-0.1.3.tar`。
3. 默认仅本机访问，空数据卷免登录。若要开放给局域网，先完成下节的 NAS 配置。
4. 执行以下命令，等待状态变为 `healthy`。

```sh
docker compose config -q
docker compose up -d --no-build --pull never --wait --wait-timeout 120
docker compose ps
```

本机访问 http://127.0.0.1:3110 。离线启动无需安装 Node.js 或拉取镜像。插件依赖和外部服务仍需相应网络。

## NAS 局域网配置

首次部署时，在部署目录新建仅管理员可读写的 `.env`，分别设置 `FLOW_SPACES_PASSWORD` 和 `FLOW_SPACES_TOKEN`。每行使用 `变量名=值` 格式。使用不同的随机值，密码用于网页登录，令牌用于 API 鉴权。不要使用 NAS 管理员密码，不要把文件放入离线包。已有配置请保留。

在 `compose.yaml` 的 `services.flow-spaces` 下替换端口和环境变量，并添加 `env_file`。将下方三处示例 IP 都改为 NAS 的固定局域网地址，保留原有卷挂载和其他字段。

```yaml
    ports:
      - "192.168.1.200:3110:3110"
    environment:
      HTTP_HOST: "192.168.1.200"
      CORS_ORIGIN: http://192.168.1.200:3110
    env_file: .env
```

使用 http://192.168.1.200:3110 登录。此示例仅适用于可信内网，不要直接映射到公网。`HTTP_HOST` 只填主机名或 IP。插件用它生成图片地址，旧历史中的绝对链接不会随配置更改。通过「设置 → 商店源」选择 npm 官方源或大陆加速源。代理地址应从容器内可达，留空沿用默认网络。

## 保留数据升级

1. 在原部署目录运行 `docker compose ps`，确认项目和容器。沿用原目录、项目名和原有的 `-p` 参数（如有）。将新版 ZIP 解压到另一个目录，以免覆盖配置。
2. 暂停写入，备份原 `compose.yaml`、`.env` 和数据卷。下例适用于 Linux shell 或 PowerShell 7.4 及以上。每次使用新的备份文件名，并妥善保存备份。

```sh
docker compose exec -T flow-spaces tar -C / -czf - data app/packages/server/public > before-0.1.3.tar.gz
tar -tzf before-0.1.3.tar.gz
```

3. 从解压目录加载新镜像。回到原部署目录，仅将原配置的 `image` 改为 `flow-spaces:0.1.3`。保留原端口、凭据、`HTTP_HOST` 和数据卷。若旧版 NAS 缺少 `HTTP_HOST`，按上节补齐。
4. 运行首次安装第 4 步的命令。无需先卸载旧容器。**不要执行 `docker compose down -v`**，这会删除数据卷。
5. 检查工作流、Mini App 历史和图片。若数据看似为空，先核对项目名及挂载卷。应用数据位于 `/data`，上传文件等位于 `/app/packages/server/public`。

## 验收和回退

- 访问服务的 `/api/health`，确认返回 `status: ok`。登录后在「关于」查看服务端版本，在工作流列表查看「批量上传文件」。
- 若启动失败，运行 `docker compose logs --tail 100 flow-spaces`。检查 3110 端口、卷权限及镜像标签。
- 回退时恢复原 Compose 配置和旧镜像（如 `flow-spaces:0.1.2`），在原目录再次执行首次安装第 4 步。回退镜像不会自动还原数据。若需恢复备份，先停止写入并保留当前数据副本。

## 从源码构建

仅在源码仓库根目录执行。先安装符合根目录 `package.json` 要求的 pnpm 和 Node.js 22，再生成镜像。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @flow-spaces/server build
docker compose build
docker image save -o flow-spaces-0.1.3.tar flow-spaces:0.1.3
```
