b48_microbreach_sampler

Что делает
- Ничего не меняет в торговле и кошельке.
- Работает как отдельный read-only sidecar.
- Читает актуальный watchlist JSON, подписывается на market websocket по token ids,
  ловит окна <= 1.005 и пишет отдельный microbreach ledger.

Что ставится
- tools/b48_microbreach_sampler.js
- tools/b48_watchlist_probe.js
- /etc/systemd/system/polyyesno-microbreach.service

Что пишет
- data/crypto15m_ws_microbreach_ledger.jsonl
- data/crypto15m_ws_microbreach_summary.json
- data/crypto15m_ws_microbreach_heartbeat.txt
- data/crypto15m_ws_microbreach_state.json
- data/crypto15m_ws_microbreach_debug.json

Безопасность этапа
- кошелек не используется
- ордера не ставятся
- существующий wsdetector не заменяется
- патч additive: отдельный сервис + отдельные файлы данных

Если parser не понял watchlist
1) проверить probe:
   node /root/polyyesno/tools/b48_watchlist_probe.js
2) посмотреть найденные файлы и пары
3) при необходимости потом делать уже точечный b49 под ваш реальный формат watchlist
