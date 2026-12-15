#!/bin/bash
set -euo pipefail
w=node_modules/.bin/wrangler
if ! "$w" d1 info lab-cloud-quotes >/dev/null 2>&1; then
  "$w" d1 create lab-cloud-quotes --no-update-config
fi
for queue in lab-quotes-dlq lab-quotes-jobs; do
  "$w" queues info "$queue" >/dev/null 2>&1 || "$w" queues create "$queue"
done
"$w" d1 list --json | node -e 'let db=JSON.parse(require("fs").readFileSync(0)).find(x=>x.name==="lab-cloud-quotes"); console.log(db.uuid)' > .lab-db-id

node -e '
const fs=require("fs");
const id=fs.readFileSync(".lab-db-id","utf8").trim();
if(!/^[a-f0-9-]{36}$/.test(id))throw Error("Invalid D1 id");
for(const file of ["api.jsonc","worker.jsonc"]){
 const config=JSON.parse(fs.readFileSync(file,"utf8"));
 config.d1_databases[0].database_id=id;
 fs.writeFileSync(file,JSON.stringify(config,null,2)+String.fromCharCode(10));
}'
