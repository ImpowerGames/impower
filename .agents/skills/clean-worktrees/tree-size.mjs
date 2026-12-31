import { scanTree } from "./tree-scan.mjs";

const { bytes, unreadable } = await scanTree(process.env.IMPOWER_TREE_TO_SIZE);
process.stdout.write(JSON.stringify({ bytes, unreadable }));
