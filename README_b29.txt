b29

Что изменено:
- добавлен безопасный фоновый сбор наблюдений через systemd timer
- добавлен wrapper tools/run_crypto15m_observe.sh
- добавлены systemd units:
  - polyyesno-observe.service
  - polyyesno-observe.timer

Зачем:
- ручной цикл наблюдения дал только один запуск
- теперь наблюдение можно копить автоматически раз в минуту без ручной shell-петли

Что не изменено:
- discovery/watchlist/scanner не трогаются
- wallet execution не добавляется
- стратегия не меняется
