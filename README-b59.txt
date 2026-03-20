b59 — additive hotset capture sidecar

Что делает:
1. Не трогает текущий wsdetector и watchlist.
2. Поднимает отдельный sidecar-сканер по hotset BTC/ETH.
3. Берёт 4-6 ближайших 15m окон из crypto15m_watchlist.json.
4. Агрессивно, но консервативно по rate-limit, опрашивает order books batch endpoint.
5. Ведёт отдельные уровни:
   near <= 1.03
   raw < 1.00
   strong < 0.97
   elite < 0.93
   extreme < 0.90
6. Пишет информативный отчёт и heartbeat.

Новые файлы данных:
- /root/polyyesno/data/crypto15m_capture59_report.txt
- /root/polyyesno/data/crypto15m_capture59_heartbeat.txt
- /root/polyyesno/data/crypto15m_capture59_state.json
- /root/polyyesno/data/crypto15m_capture59_events.jsonl

Новый сервис:
- polyyesno-capture59.service

Логика безопасности:
- патч добавочный;
- текущий контур не заменяет;
- если sidecar не понравится, его можно просто stop/disable и удалить unit.
