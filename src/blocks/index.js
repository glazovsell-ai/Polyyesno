const { walletBlock } = require("./wallet");
const { runBlock } = require("./run");
const { settingsBlock } = require("./settings");
const { helpBlock } = require("./help");
const { marketsBlock } = require("./markets");

function buildBlocks(ctx) {
  return [
    helpBlock(ctx),
    walletBlock(ctx),
    runBlock(ctx),
    settingsBlock(ctx),
    marketsBlock(ctx),
  ];
}

module.exports = { buildBlocks };
