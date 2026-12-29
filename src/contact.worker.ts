import { createContacts } from "./contact.ts";
import type { PoseRequest, PoseReply } from "./simulation.ts";

let solver: ReturnType<typeof createContacts> | undefined;
self.onmessage = ({ data }: MessageEvent<PoseRequest>) => {
  if (data.patterns) solver = createContacts(data.patterns);
  if (!solver) throw Error("Missing cloth profiles");
  if (data.spots && data.center !== undefined)
    solver.arrange(data.spots, data.center);
  solver.advance(data.time, data.wind, data.buffer);
  const answer: PoseReply = { revision: data.revision, buffer: data.buffer };
  self.postMessage(answer, { transfer: [data.buffer.buffer] });
};
