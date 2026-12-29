import next from "next";
import { localServer } from "../worker/local.ts";
import { prepare } from "./prepare.ts";

const port = Number(process.env.PORT || 3000);
const bundle = await prepare(true);
const nextApp = next({ dev: true, webpack: true, hostname: "127.0.0.1", port });
await nextApp.prepare();
const server = await localServer(
  nextApp.getRequestHandler(),
  port,
  process.env.MEMORIAL_DB || ".cache/ribbons.sqlite",
);
server.httpServer.on("upgrade", nextApp.getUpgradeHandler());
console.log(server.url);
async function shutdown() {
  await Promise.all([server.close(), bundle?.dispose(), nextApp.close()]);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
