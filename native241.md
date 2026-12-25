# v24.2.1 · חיבור ישיר מתוך Sites

**המסלול הישיר חסום בתצורה שנבדקה.** ב־25.12.2026 בדיקת היכולות הזמינות של Sites החזירה אירוח Cloudflare ואחסון D1 ו־R2. לא הוצג ממשק מודל למנוי של משתמש האתר. מנגנון MCP של האתר מאפשר ל־ChatGPT לקרוא לכלי האתר. אין בכך הרשאה לקריאה בכיוון ההפוך.

בגרסה [1.0.4](https://github.com/TauricResearch/TradingAgents/blob/d25ed9596a620534371509bad36966af32d732e0/docs/models.md#L22) יש תמיכה במנוי דרך התחברות עצמאית בטרמינל. [הספק המקורי](https://github.com/TauricResearch/TradingAgents/blob/d25ed9596a620534371509bad36966af32d732e0/src/models/providers.ts#L160-L163) דורש נתיב לקובץ ההתחברות שלו. כניסה ל־Sites לבדה אינה מספקת נתיב כזה. [OpenAI מפרידה בין חיוב המנוי לבין חיוב ה־API](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform).

## בדיקת חסימה

לאחר בניית המקור אפשר להריץ מהשורש עם `node --input-type=module -e 'import p from "./native241.mjs"; await p.test()'`. הבדיקה יוצרת את המנוע המקורי עם ספק chatgpt, בלי קובץ הזדהות ועם תעבורה חסומה. גם ב־Node 24 וגם ב־workerd מקומי באריזה של verify.sh התקבלה השגיאה `a ChatGPT model needs the sign-in's file` לפני ניסיון רשת כלשהו. זוהי הצלחה של בדיקת החסימה בלבד. לא בוצעה קריאה למודל או פריסה. אין צורך להעתיק קובצי התחברות אל האתר.
