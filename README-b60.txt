b60

Что исправлено относительно b59:
- файл отчёта создаётся сразу при старте, а не только после первого цикла
- отчёт зеркалится в знакомые пути:
  - /root/polyyesno/data/crypto15m_ws_microbreach_report_debug.txt
  - /root/polyyesno/data/crypto15m_ws_heartbeat_human.txt
- основной b47/wsdetector не трогаем
- b59 sidecar отключается

Новые файлы:
- /root/polyyesno/data/crypto15m_capture60_report.txt
- /root/polyyesno/data/crypto15m_capture60_heartbeat.txt
- /root/polyyesno/data/crypto15m_capture60_state.json
- /root/polyyesno/data/crypto15m_capture60_events.jsonl

Сервис:
- polyyesno-capture60.service
