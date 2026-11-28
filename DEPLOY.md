# Выкладка Tanks Online X на Render (бесплатно) + постоянная база аккаунтов

Render на бесплатном тарифе стирает файлы при каждом перезапуске, поэтому аккаунты хранятся во внешней
бесплатной базе Upstash Redis (не удаляется, без карты).

## 1. База (Upstash) — 3 минуты
1. Зайди на https://upstash.com → Sign up (через GitHub).
2. Create Database → имя `tanks`, Type: Regional, регион ближе к Европе (например eu-central-1), Free.
3. На странице базы найди раздел **REST API** и скопируй два значения:
   `UPSTASH_REDIS_REST_URL` и `UPSTASH_REDIS_REST_TOKEN`.

## 2. Код на GitHub
1. github.com → New repository → имя `tanks-online-x`, Public → Create.
2. Нажми «uploading an existing file», перетащи **содержимое** распакованного mp.zip
   (server.js, package.json, public/, data/ и т.д. — не саму папку и не zip) → Commit changes.
   Папку `data` с users.json заливать не нужно, если она есть.

## 3. Render
1. https://render.com → Sign up через GitHub.
2. New + → **Web Service** → выбери репозиторий `tanks-online-x`.
3. Настройки: Runtime Node, Build Command `echo ok`, Start Command `node server.js`, Instance Type **Free**.
4. Environment Variables → добавь две переменные из шага 1:
   `UPSTASH_REDIS_REST_URL` и `UPSTASH_REDIS_REST_TOKEN`.
5. Create Web Service. Через пару минут получишь адрес вида `https://tanks-online-x.onrender.com`.
6. В логах должна быть строка `база аккаунтов: redis`. Если написано `file` — переменные не заданы.

## 4. Проверка
- Открой адрес, зарегистрируйся, зайди в бой.
- Render → Manual Deploy → Restart. После перезапуска войди тем же именем и паролем: аккаунт должен остаться.

## Важно знать
- Бесплатный сервис Render засыпает через 15 минут без посетителей; первый заход после сна грузится ~50 секунд.
  Чтобы не спал, можно раз в 10 минут пинговать `/health` бесплатным сервисом (например UptimeRobot).
- Бои идут в памяти сервера: при перезапуске текущие бои обрываются, а аккаунты и прогресс остаются.
- Если сервер не может прочитать базу при старте, он не запускается (чтобы случайно не затереть аккаунты).
- Лимит бесплатного Upstash (500K команд в месяц) для начала хватает: запись идёт раз в несколько секунд и только при изменениях.
