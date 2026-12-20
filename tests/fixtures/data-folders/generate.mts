// usage: tsx gen.ts <tagWorktree> <outDir>
import path from "node:path"
import { mkdir } from "node:fs/promises"
const [tag, out] = process.argv.slice(2)
const r = "/__fixture__"
const imp = (p: string) => import(path.join(tag, "src/server", p))
const tryImp = async (p: string) => { try { return await imp(p) } catch { return null } }
await mkdir(out, { recursive: true })
const log = (m: string) => console.log(m)

const homes = await (await imp("spaces/spaceHomes.ts")).openSpaceHomes(out)
const repoSpace = { id: "ws-repo", label: "Repo space" }
const plainSpace = { id: "ws-plain", label: "Plain space" }
await homes.set(repoSpace, `${r}/repo`)
await homes.set(plainSpace, `${r}/managed/spaces/plain-space`, true)
await homes.setEmoji(repoSpace, "🛠")

await homes.setAbout(repoSpace, { topic: "Fixture topic", links: [] })
await homes.setPermissionMode(repoSpace, "auto")
await homes.addAllowRule(repoSpace, "Bash(git status)")
await homes.setSetupCommand(repoSpace, "pnpm install")

const groups = await (await imp("spaces/spaceGroups.ts")).openSpaceGroups(out)
await groups.create("Fixture group", "📁")

const es = await (await imp("engine/engineSessions.ts"))
const spaces = await es.openEngineSpaces(out)
await spaces.add(repoSpace); await spaces.add(plainSpace)
const sessions = await es.openEngineSessions(out)
await sessions.add({ paneId: "pane-1", tabId: "tab-1", workspaceId: repoSpace.id, spaceLabel: repoSpace.label, name: "alpha", agentType: "claude", cwd: `${r}/repo/.claude/worktrees/alpha`, sessionId: "sess-alpha" })
await sessions.add({ paneId: "pane-2", tabId: "tab-2", workspaceId: plainSpace.id, spaceLabel: plainSpace.label, name: "beta", agentType: "claude", cwd: `${r}/managed/spaces/plain-space`, sessionId: "sess-beta" })

const wt = await (await imp("worktrees/worktreeRecords.ts")).openWorktreeRecords(out)
await wt.started("pane-1", { paneId: "pane-1", name: "alpha", repo: `${r}/repo`, branch: "worktree-alpha", base: "main" })
const fa = await (await imp("worktrees/folderAgents.ts")).openFolderAgents(out)
await fa.started("pane-2", { paneId: "pane-2", name: "beta", workspaceId: plainSpace.id, folder: `${r}/managed/spaces/plain-space`, worktrees: [] })

const { openSettingsStore } = await imp("settings/settingsStore.ts")
const settings = await openSettingsStore(out)
await settings.set("voiceOn", true)
await settings.set("spendingOn", true)

const dec = await imp("spaces/spaceDecisions.ts")
const sd = dec.diskSpaceDecisions(out, `${r}/managed`)
const entry = (q: string) => ({ at: new Date("2026-12-01T10:00:00Z"), question: q, answer: "Yes", reason: "fixture", who: "owner", link: "" })
await sd.append(sd.fileFor(repoSpace.id, `${r}/repo`), entry("Repo space decision?"))
await sd.append(sd.fileFor(plainSpace.id, null), entry("Plain space decision?"))

const phone = await (await imp("phone/deviceStore.ts")).openPhoneStore(out)
await phone.add("Fixture phone", "100.64.0.9", "lead")
await phone.settled?.()
const ps = await tryImp("settings/providerSecrets.ts")
if (ps) { const s = ps.openProviderSecrets(out); await s.set("openrouter", "sk-fixture-0000000000", "bound-fixture"); await s.settled() }

const ld = await (await imp("lead/leadDesk.ts")).openLeadDesk(out)
await ld.setDesk({ workspaceId: repoSpace.id, personId: "person-1", paneId: "pane-lead" })
const added = await ld.addDecision({ title: "Fixture card?", options: ["A", "B"], pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: repoSpace.id, space: repoSpace.label, paneId: "pane-1", agent: "alpha", sessionId: "sess-alpha", pr: null }, raisedBy: { paneId: "pane-1", name: "alpha" } } as any)
log("card " + JSON.stringify(added).slice(0, 80))
const st = await (await imp("messages/store.ts")).openStore(out)
await st.add({ kind: "prompt", text: "hello fixture", queued: false, workspaceId: repoSpace.id, paneId: "pane-1", agentName: "alpha", agentType: "claude" } as any)
await st.add({ kind: "reply", text: "reply fixture", transcriptPath: "", workspaceId: repoSpace.id, paneId: "pane-1", agentName: "alpha", agentType: "claude" } as any)
log("ok")
