# Темы сообщества

Темы из этой папки видны в Nexus: «Настройки» → «Внешний вид» → «Темы сообщества».

## Как предложить свою тему

1. В Nexus настройте оформление и нажмите «Сохранить в файл…» — получится файл `.nexustheme`.
2. Откройте [новое обращение](https://github.com/KioshiKazemaru/nexus-launcher/issues/new?title=%D0%A2%D0%B5%D0%BC%D0%B0%3A%20) и приложите файл (если GitHub не принимает `.nexustheme`, упакуйте его в `.zip`).
3. Напишите название темы, своё имя или ник и одну фразу о ней.

Или сразу пришлите pull request: файл в `themes/` и строка в `themes/index.json`.

## Формат `index.json`

```json
{
  "format": "nexus-theme-gallery",
  "version": 1,
  "themes": [
    { "id": "paper", "name": "Бумага", "author": "Nexus", "description": "…", "file": "paper.nexustheme" }
  ]
}
```

- `id` и имя файла — латиница в нижнем регистре, цифры и дефис.
- `name` — до 40 символов, `description` — до 200.
- Файл темы — до 8 МБ (вместе с картинкой фона).
