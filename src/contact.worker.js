import { createContacts } from "./contact.js";

let solver;
self.onmessage = ({ data }) => {
  if (data.patterns) solver = createContacts(data.patterns);
  if (data.spots) solver.arrange(data.spots, data.center);
  solver.advance(data.time, data.wind, data.buffer);
  self.postMessage({ revision: data.revision, buffer: data.buffer }, [
    data.buffer.buffer,
  ]);
};
