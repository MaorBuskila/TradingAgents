# v24.1 — בדיקת המקור ללא שינויים

ב־25.12.2026 נבדקה גרסה `1.0.4` מארכיון GitHub של [TauricResearch/TradingAgents](https://github.com/TauricResearch/TradingAgents/tree/d25ed9596a620534371509bad36966af32d732e0). מזהה הקומיט בכותרת הארכיון תאם למזהה שהתקבל מ־GitHub API. בדיקת SHA-256 לפני ההתקנה ואחרי ההרצה עברה לכל 237 קובצי המקור. קובצי הבנייה והתלויות נשארו בסביבת בדיקה זמנית.

- Node.js 22.24.0 (כמו גרסת 22 ב־CI) וגם 24.24.0, npm 11.21.3, Bun 1.4.5
- SHA-256 של `package-lock.json` הוא `fba579dbbae66ef3e4e50872234e1bf8515ca5043614251b1575688be21ae9c6`

| שלב לפי ‎.github/workflows/build.yml | תוצאה מקומית בשתי הגרסאות |
|---|---|
| `npm run ci:install` | עבר, 203 חבילות |
| `npm run typecheck` | עבר לקוד ולסקריפטים |
| `npm run lint` | עבר, 220 קבצים ללא תיקונים |
| `npm run compile` | עבר, כולל בניית TypeScript ויצירת קובץ הפעלה ב־Bun |
| `sh scripts/smoke.sh dist-bin/tradingagents "$scratch"` | עבר, כולל גרסה, עזרה, שאלה עם תשובה מדומה ובידוד הגדרות |

הבדיקה הרשמית מפעילה זמנית מדמה מקומי ב־127.0.0.1, מזרימה תשובה קבועה ומכבה אותו ביציאה. לא נפתח שרת חיצוני ולא הופעל מודל בתשלום. התקבלה אזהרה על ברירת מחדל של 32,768 טוקנים למדמה. אין בפרויקט סקריפט `npm test`.

בבדיקת בקרה נפרדת, `node dist/cli/main.js -p 'Say hello.'` בסביבה נקייה ללא הזדהות החזיר קוד 2 והודעה `No model is set yet`. מכאן שהבנייה והפעלת ה־CLI תקינות, אבל הפעלת מודל אמיתי מתוך ChatGPT Sites, נתוני שוק ואיכות המחקר לא נבדקו בשלב הזה.

## שחזור בתיקיית מקור נקייה בקומיט שנבדק

```sh
set -eu
scratch=$(mktemp -d)
export TRADINGAGENTS_NO_UPDATE_CHECK=1
npm run ci:install
npm run typecheck
npm run lint
npm run compile
env -i PATH="$PATH" HOME="$scratch" TRADINGAGENTS_NO_UPDATE_CHECK=1 \
  sh scripts/smoke.sh dist-bin/tradingagents "$scratch/smoke"
```
