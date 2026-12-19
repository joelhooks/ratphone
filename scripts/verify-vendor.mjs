import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const archive = new URL("../vendor/rat-stack/capability-214f8350.tgz", import.meta.url)
const note = readFileSync(new URL("../vendor/rat-stack/UPSTREAM.md", import.meta.url), "utf8")
const digest = createHash("sha256").update(readFileSync(archive)).digest("hex")
if (!note.includes(`\`${digest}\``)) {
  console.error(
    `Vendored capability archive digest ${digest} is not the one in vendor/rat-stack/UPSTREAM.md. The archive changed without review. Fix: rebuild it with \`bash vendor/rat-stack/pack.sh ../rat-stack --check\`.`,
  )
  process.exit(1)
}
console.log(`vendor ok ${digest}`)
