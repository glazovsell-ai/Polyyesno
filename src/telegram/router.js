function normalizeText(t) {
  return (t || "").toString().trim();
}

function createRouter(blocks) {
  const handlers = [];

  for (const b of blocks) {
    for (const h of b.handlers || []) {
      handlers.push({
        name: `${b.name}:${h.name}`,
        match: h.match,
        handle: h.handle,
      });
    }
  }

  async function route(ctx) {
    const kind = ctx.kind || "message";
    const text = normalizeText(ctx.text);

    for (const h of handlers) {
      try {
        if (h.match({ ...ctx, kind, text })) {
          await h.handle({ ...ctx, kind, text });
          return true;
        }
      } catch (e) {
        ctx.log.error("handler failed", h.name, e?.message || e);
        await ctx.send("Ошибка обработки. Смотри логи сервера.");
        return true;
      }
    }
    return false;
  }

  return { route };
}

module.exports = { createRouter };
