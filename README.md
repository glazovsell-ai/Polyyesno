# poly-arby

Telegram bot skeleton with modular blocks (wallet / run / settings / markets / scan).
Bottom panel is a persistent Reply Keyboard: **Мойкош / Запуск / Настр**.

## Install & run (manual)
```bash
cd /root/poly-arby
npm install
npm run start
```

## Install as a systemd service (recommended)
This project ships a unit file in `deploy/poly-arby.service`, but it must be installed into `/etc/systemd/system/`.

```bash
cd /root/poly-arby
bash install_service.sh
```

Check:
```bash
systemctl status poly-arby --no-pager
journalctl -u poly-arby -n 100 --no-pager
```

Remove service:
```bash
cd /root/poly-arby
bash uninstall_service.sh
```

## Config
- Telegram token is embedded for tests (can be overridden by env `TG_TOKEN`).
- Data is stored in `data/db.json`.
