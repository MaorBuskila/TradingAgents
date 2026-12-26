# TradingAgents · תוכנית עבודה v24

מקור משותף לכל השיחות בענף `ops/v24-governance` · [כללי עבודה](AGENTS.md) · 26.12.2026

## היעד הנוכחי

להזין NVDA ושאלה במעבדה הפרטית 24.5 ולקבל בדף המניה דוח עדכני עם ראיות, עלות ומגבלות, בלי להכין קלט או תשובות ידנית.
שלב 1 פתוח. [גרסת המעבדה שנבדקה](https://github.com/MaorBuskila/TradingAgents/tree/8cfcd7a582b12baf037258741b66c88af109b397/stage1) היא בסיס להשוואה. בדקו HEAD לפני עבודה.

## הבא לפי סדר

| מזהה | מצב ובעלות | פעולה ותנאי סיום |
|---|---|---|
| S1-CHECK | DONE · audit-64b822 | 2026-12-26T00:01 UTC · [lab/stage1-nvda · stage1/](https://github.com/MaorBuskila/TradingAgents/tree/8cfcd7a582b12baf037258741b66c88af109b397/stage1) ללא שינוי מאז 8cfcd7a5. סקירה, test-gate ‏3/3 ו־3 בדיקות דמה ל־confirm, ללא ריצה חיה. S1-04 · data/collect.mjs מרענן מחירים ו־10-Q, אך engine/confirm.mjs דורש חלון תואם, מאפס priceFinal ומקובע עם data/fallback.mjs לדוח 2026-10-25. להוכיח גלגול יום ודוח חדש עם אימות. S1-07 · לפי README ו־engine/session.mjs נדרש מארח לצעדים ומזהה חדש לאיסוף שנקטע. להוכיח סיום ללא המשך שיחה, רענון עקבי והתאוששות ללא כפילות. |
| S1-04 | IN PROGRESS · ניהול מרכזי / נתונים | המשך · bars500 · 2026-12-26T06:55 UTC · lab/stage1-nvda @ 6819bf58 · [58cf99b4](https://github.com/MaorBuskila/TradingAgents/commit/58cf99b479c6759a0400f427e7ee6f86a0f51867) · stage1/dev + data · הושלם חיבור קריאה בלבד ב־Dev ובמעבדה פרטית. 5×100 נרות לפי סימול ומזהה אחיד. 194 בדיקות Dev ו־52 בדיקות מעבדה עברו. המחירים גולמיים ללא אישור סופיות. נותרו בדיקת יום חדש ודוח SEC חדש. · ui-sec64 · 2026-12-26T08:09 UTC · lab/stage1-nvda @ 58cf99b4 · [5edcaad1](https://github.com/MaorBuskila/TradingAgents/commit/5edcaad191d2eca0ced5f719a5c25ad4460069e2) · stage1/data · בדיקת 10-Q דרך מארח, דוח 25.10 שהוגש 9.12. גישה ישירה במעבדה HTTP 403, נשמרו נתונים מתוארכים. נותר אימות רענון עצמאי לדוח חדש. · queue64 · 2026-12-26T08:23 UTC · lab/stage1-nvda @ 5edcaad1 · [b078dbce](https://github.com/MaorBuskila/TradingAgents/commit/b078dbce57abf8fd4d2610688bfd08e5f139b4cd) · stage1/host · שליפה דינמית של מסמך SEC לפי CIK, תקופה ועמודה רבעונית עברה על 10-Q מ־9.12. הגישה הישירה במעבדה עדיין 403. נותרו רענון ללא צ׳אט ובדיקת יום חדש המתוזמנת ל־29.12 04:30 ישראל. · once64 · 2026-12-26T08:32 UTC · lab/stage1-nvda @ b078dbce · IN PROGRESS · stage1/host/test-quarter.mjs · אימות מעבר בין דוחות SEC |
| S1-07 | IN PROGRESS · ניהול מרכזי / קבלה | המשך · bars500 · 2026-12-26T06:55 UTC · lab/stage1-nvda @ 6819bf58 · [58cf99b4](https://github.com/MaorBuskila/TradingAgents/commit/58cf99b479c6759a0400f427e7ee6f86a0f51867) · stage1/host + engine + ui · בדיקה אוטונומית בענן על NVDA עד 24.12 הושלמה, חלונות 500 ו־21, שתי ראיות, שחזור זהה ואפס קרדיטי ספק. בדיקת מעבר מחמישי לשני עברה במדמה. בדיקה חד־פעמית אחרי האיסוף ב־28.12 בשעה 21:30 ניו יורק, ללא שינוי אוטומציות קיימות. נותרו אימות חלון חדש בפועל ובדיקת דפדפן. · ui-sec64 · 2026-12-26T08:09 UTC · lab/stage1-nvda @ 58cf99b4 · [5edcaad1](https://github.com/MaorBuskila/TradingAgents/commit/5edcaad191d2eca0ced5f719a5c25ad4460069e2) · stage1/ui + engine + host · מעבדה פרטית v8 בלבד. 56 בדיקות ובדיקת חבילה עברו. MCP חי על 500 נרות, שתי ראיות, שחזור ואפס קרדיטים. הטופס יוצר ריצה ומכין מעבר לצ׳אט שדורש שליחה. חסרים הפעלה ללא שליחה ואימות בדפדפן עקב חסימת הזדהות. ללא שינוי תזמונים. · queue64 · 2026-12-26T08:23 UTC · lab/stage1-nvda @ 5edcaad1 · [b078dbce](https://github.com/MaorBuskila/TradingAgents/commit/b078dbce57abf8fd4d2610688bfd08e5f139b4cd) · stage1/engine + ui + host · מעבדה פרטית v9. עברו 60 בדיקות ובדיקת שילוב Dev. בתור MCP נשמרה שאלה, נטענו 500 נרות עד 24.12 ודוח מתוארך. הדוח שוחזר עם שתי ראיות, 3 צעדים, אפס קרדיטים ותור ריק. הפעלה מצ׳אט בלבד. אין תזמון לתור. אומת בדפדפן פרטי מכפתור המחקר דרך התור, הפעלת MCP מהצ׳אט ועד עדכון אוטומטי באותו עמוד ושחזור בטעינה מחדש. נותרה הפעלת רקע ללא שליחה מהצ׳אט. · once64 · 2026-12-26T08:32 UTC · lab/stage1-nvda @ b078dbce · IN PROGRESS · stage1/integration/once* · אישור משתמש למשימת ענן אחת במעבדה בלבד לבדיקת התור ללא המשך שיחה |

S1-05 ו־S1-06 עברו בהיקף המעבדה עם מארח פעיל ובדיקות אינטגרציה. הרצה עצמאית ברקע ושילוב ספק חי טרם הוכחו.
בעלות שלב 1 נשמרת ב־`lab/stage1-nvda` גם עבור stage1/host ו־stage1/integration. אין אישור קידום.

## עבודה מקבילה שמורה

| בעלים | ענף ומצב אחרון |
|---|---|
| ENGINE | `dev/v24-upstream` · 55eb7e7d · סקירת תיקוני INT והוכחת בחירת כלים ושחזור במנוע המקורי |
| INTEGRATION | `integration/v24` ו־int-028 עד int-030 תחת integration · [#16](https://github.com/MaorBuskila/TradingAgents/pull/16) ב־62a05b7b מעל #15, #14 ו־#10. סקירה פתוחה. לבדוק מקור, התאמות מחיר ו־gitlink. SOFI נדרש למסלול בנקים |
| UI | `ui/v24-browser` וענפי UI-003 עד UI-006 · סקירת #8, #9, #11, #12 לפי planning-ui.md בענף הממשק |
| PRS | `feature/upstream-improvements` · PRS3 בביצוע מ־ac581569859cfb3654979bc98f7e0f6dd3f77bd0 ב־25.12 19:06 UTC. NEWS, CANDLES, HISTORY בנתיבים המקבילים תחת prs-lab ומנהל ב־planning-prs.md |
| REGISTRY | `ops/pr-registry-v24` · שימור תור הסקירה. אין הפעלת P1 אוטומטית |
| SMART MONEY | `feature/smart-money` · SM-006.3 חקר קניות משותפות ופיזור בלבד ב־72a53214. 37 בדיקות עברו, כיסוי חלקי ויעד הסיכון לא הושג. מעקב SM-006.2 וסיכום שבועי נשארים ללא שינוי |

## מסירה בין שיחות

לרישום חדש השתמשו בשורה אחת לכל משימה עם מזהה, מצב, בעלים, ענף ובסיס, נתיבים, UTC, ראיות והצעד הבא.
מצבים אפשריים הם TODO, IN PROGRESS ו־DONE. חסם נרשם בשורה עצמה. רק משימה שסומנה פנויה ניתנת להקצאה חופשית.
שיחות שכבר עובדות שומרות על ההקצאה שלהן. בהמשך ראשון יש להעביר רק את העדכון שלהן לכאן לפי ה־SHA הנוכחי, בלי להעתיק מסמך ישן. היסטוריה פרטית ונתוני שחזור קודמים נשמרו בארכיון המקורי.
