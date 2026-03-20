b28

Цель:
не трогать discovery/scanner/execution, а добавить накопительный слой наблюдения за сигналами.

Что даёт:
- видно, появляются ли вообще окна raw-arb/entry-viable со временем;
- видно, это всегда rail-book или иногда книги раскрываются;
- можно оценивать не один snapshot, а накопленную статистику за часы.

Новые файлы после запуска:
- data/crypto15m_observe.json
- data/crypto15m_observe_report.txt

Запуск:
node /root/polyyesno/tools/update_crypto15m_observe.js
