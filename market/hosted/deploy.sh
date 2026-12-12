set -eu
node hosted/build.mjs
node hosted/backend.mjs
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R hosted/deflop-market/{api,public,vercel.json,requirements.txt} "$tmp/"
mkdir "$tmp/.vercel"
cp hosted/deflop-market/.vercel/project.json "$tmp/.vercel/"
(cd "$tmp"; "$1" deploy --yes --prod)
