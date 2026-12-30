#!/bin/sh
set -eu
export PATH=/usr/local/bin:$PATH
umask 077
cd "$HOME/flow-spaces"
exec 9>.release.lock
flock -n 9 || { echo 'NAS release in progress' >&2; exit 1; }
test "$(uname -m)" = x86_64
test -r .env
test -w .
docker compose config -q
old=$(docker compose config --images)
cid=$(docker compose ps -q flow-spaces)
test "$(docker inspect -f '{{.State.Health.Status}}' "$cid")" = healthy
test "$(docker inspect -f '{{.Config.Image}}' "$cid")" = "$old"
echo "NAS $old healthy"
target=$1
if [ "$1" = check ]; then target=$2; fi
current=${old#flow-spaces:}
test "$current" != "$old"
test "$current" != "$target"
test "$(printf '%s\n' "$current" "$target" | sort -V | tail -1)" = "$target"
if [ "$1" = check ]; then exit 0; fi

image="flow-spaces:$1"
archive=".release-$3.tar"
printf '%s  %s\n' "$3" "$archive" | sha256sum -c -
docker load -i "$archive"
test "$(docker image inspect -f '{{.Os}}/{{.Architecture}}' "$image")" = linux/amd64
docker run --rm --network none "$image" node -e "process.exit(require('./package.json').version === '$2' ? 0 : 1)"
backup="backup-before-$1-$(date +%Y%m%d-%H%M%S)"
mkdir "$backup"
cp -p compose.yaml .env "$backup/"
echo "Backup $PWD/$backup"
sed "s|^    image: flow-spaces:.*|    image: $image|" compose.yaml > "$backup/new.yaml"
test "$(docker compose -f "$backup/new.yaml" --project-directory "$PWD" config --images)" = "$image"
up() {
    docker compose up -d --no-build --pull never --wait --wait-timeout 120
}
rollback() {
    echo "Restoring $old" >&2
    cp -p "$backup/compose.yaml" compose.yaml
    up
}
trap rollback EXIT
trap 'exit 1' HUP INT TERM
docker compose stop -t 30 flow-spaces
docker run --rm --user 0 --volumes-from "$cid":ro --network none "$old" \
    tar -C / -czf - data app/packages/server/public > "$backup/volumes.tar.gz"
tar -tzf "$backup/volumes.tar.gz" >/dev/null
mv "$backup/new.yaml" compose.yaml
up
curl -fsS --max-time 10 http://192.168.1.200:3110/api/health | grep -E '"status"[[:space:]]*:[[:space:]]*"ok"'
trap - EXIT HUP INT TERM
rm -f "$archive"
docker compose ps
