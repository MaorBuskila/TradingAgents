# ניהול הצעות מ־TradingAgents

25.12.2026 · [מקור](https://github.com/TauricResearch/TradingAgents/pulls) · [מאגר](pr-registry.json) · 124 פתוחות כולל טיוטה אחת. 122 ל־main ושתיים ל־0.7.x.

## P027 · השוואה מול המנוע המקורי

[דוח ותוצאות](https://github.com/MaorBuskila/TradingAgents/tree/f0bfed99fc9f884a6b25adf9143a1e478121a69c/integration/p027) · 31 בדיקות עברו בכל גרסה. מתוך 14 תרחישים, 9 זהים ו־5 שינויים צפויים. נבדקו כל 16 הצעות P0. אימות ספק מול דיווחי בנקים נותר פתוח. הרצה מקומית בלבד ללא פריסה.

## P026 · שילוב מבודד v24.3.2

[טיוטה 10](https://github.com/MaorBuskila/TradingAgents/pull/10) · [ביקורת ותסריטי שחזור](https://github.com/MaorBuskila/TradingAgents/tree/a074aa4d14c926e6962d84ac0163911c95999e3e/integration/p026)

35 בדיקות בסיס, 9 בדיקות מתאם לאחר התיקון כולל 8 חוזרות, 2,000 תרחישי משקולות ובדיקת Worker עברו. להרצת המנוע עם התיקונים יש להריץ `sh integration/p026/engine.sh` אחרי התקנת תלויות upstream. עברו בנייה, ארבע בדיקות מנוע ובדיקת מתאם בשני סבבים עם שחזור. ההרצה השתמשה במודל ובספקים מדומים. אין פריסה. אימות תגי בנק מול SEC נותר פתוח.

## P025 · בדיקות מקומיות וביקורת עצמאית

[ביקורת טיוטות 2–4](p025/REVIEW.md) · [שחזור](p025/replay.mjs) · [תיקון מוצע ל־Worker](p025/worker-risk.patch)

הכפילויות ביומן הגולמי אינן קלט ל־Backtest הטכני שנבדק. תאריכי מסחר כפולים נדחו ועותק תדריך יומי הוחרג. תיקון דיוק נפרד ל־Sharpe ב־v23.20 אומת בסביבה מבודדת. נדרשת סקירה לפני שילוב. בטיוטה 3 מומלץ להוסיף סדרה שאינה ליניארית.

בדיקות טיוטות 5–7 עברו. ארבע בדיקות לחברות השוואה, שמונה למתאם ו־2,000 תרחישי משקולות שבהם מספר החריגות הזעירות ירד מ־276 לאפס. ללא פריסה.

## תוצאות בדיקת P0 · 25.12.2026

- [#1810](https://github.com/MaorBuskila/TradingAgents/pull/2) · שוחזר כשל דיוק. להשתמש בתיקון הקיים ב־PRS בכפוף לאינטגרציה. 2/5 baseline, 5/5 patched + 3/3 upstream
- [#1686 / #1682](https://github.com/MaorBuskila/TradingAgents/pull/3) · חלונות מלאים כבר נאכפים ב־TypeScript. לדלג על תיקוני Python לנושא הזה. 11/11 synthetic indicator tests on Node 22 and 24
- [#1781](https://github.com/MaorBuskila/TradingAgents/pull/4) · שמירה לפי סימול כבר קיימת. בשחזור יש כפילויות ביומן הגולמי. כלי סינון מבודד בלבד. 3/3 phases: write, restart, replay. 5 rows, 3 IDs. Projection rejects conflicts.

הבדיקות מקומיות. 19 בדיקות Node, שלושה שלבי זיכרון ובדיקת טיפוסים עברו. אין שינוי בפריסה. הביקורת מתועדת ב־P025.

עד שלושה נושאים במקביל בשלב הראשון. התור הוא המלצה. יש לתאם בעלות ב־planning.md לפני מימוש. לכל משימה ענף נפרד ומבקר עצמאי. אין לשלב לפני בדיקת התאמה למנוע הנעול, רגרסיה מול Maor, עלות, ראיות, בדיקת חידוש הרצה ותיעוד דרך חזרה. שינוי החלטות מחייב בדיקה היסטורית ומבחן קדימה. רק מתאם השילוב רשאי לקדם לענף שילוב בתיאום.

## מצב מקומי

[מעבדה ראשונה](https://github.com/MaorBuskila/TradingAgents/commit/17183ca581175a4b51a16eb91bfd6b70f55a250f) · [סקירת המשך PRS2](https://github.com/MaorBuskila/TradingAgents/commit/ac581569859cfb3654979bc98f7e0f6dd3f77bd0). לפי דיווח המסלול, ארבע המשימות מוכנות לסקירה. #1816 חסום על TA-Lib. ב־#1782 אומתה משפחת TFF בלבד. חסרות החלטות להערכת היומן וראיות חדשות לארבע מניות. יש לאמת מחדש מול ראש ENGINE לפני שילוב.

## תחזוקה

הסיווג הראשוני מבוסס על כותרות ותיאורים, ובמקרים חסרים גם שמות קבצים. P0 מציין צורך לבדוק נכונות בדחיפות. הוא אינו הוכחה לתקלה אצלנו. P1 אמינות, P2 הרחבה, P3 ניסוי, P4 משני, Ignore נדחה. שלושה זוגות P0 חופפים לכאורה. קשר compare מחייב השוואה לפני בחירה, related מציין זיקה בלבד.

head_sha מתעד מה נצפה. reviewed_sha מתעד סקירת קוד בלבד. null מציין מידע שטרם נבדק. local_commit מפנה למימוש הראשוני. יש לשמור היסטוריה בסגירה, לוודא מיזוג בפועל, לעדכן סטטוס מקור בנפרד מהמקומי ולבטל סקירה שהתיישנה. בחרו התאמה, העתקת קומיט או מימוש חלופי אחרי בדיקת התלויות. שינויי מקור הם קלט חיצוני ואין להריץ מהם קוד במסגרת המיון.

```sh
cd pr-management
gh pr list --state open --limit 1000 --repo TauricResearch/TradingAgents --json number,headRefOid,updatedAt > /tmp/upstream-open.json
python3 check.py /tmp/upstream-open.json
```

בדיקה ללא פרמטר בודקת עקביות מקומית בלבד. בעת רענון יש ליצור מחדש את הטבלה מהמאגר ולבדוק את כל הדפים.

## כל ההצעות

| PR | דירוג | תחום | מצב מקומי | נימוק | השוואה או זיקה |
|---|---|---|---|---|---|
| [#1810](https://github.com/TauricResearch/TradingAgents/pull/1810) | P0 | risk | [verified_overlay](https://github.com/MaorBuskila/TradingAgents/pull/10) | שוחזר כשל דיוק. להשתמש בתיקון הקיים ב־PRS בכפוף לאינטגרציה. |  |
| [#1807](https://github.com/TauricResearch/TradingAgents/pull/1807) | P0 | valuation | [covered](https://github.com/MaorBuskila/TradingAgents/pull/10) | סימולים מנורמלים כבר נספרים פעם אחת. שינויים אחרים ב־1807 מחוץ לסקירה. | 1794 |
| [#1795](https://github.com/TauricResearch/TradingAgents/pull/1795) | P0 | compute | [verified_overlay](https://github.com/MaorBuskila/TradingAgents/pull/10) | תיקון רעש עיגול בתשואות מחושבות עבר בדיקה דרך המנוע ושחזור ראיות. | 1791 |
| [#1794](https://github.com/TauricResearch/TradingAgents/pull/1794) | P0 | valuation | [covered](https://github.com/MaorBuskila/TradingAgents/pull/10) | סימולים מנורמלים כבר נספרים פעם אחת. שינויים אחרים ב־1807 מחוץ לסקירה. | 1807 |
| [#1791](https://github.com/TauricResearch/TradingAgents/pull/1791) | P0 | compute | [verified_overlay](https://github.com/MaorBuskila/TradingAgents/pull/10) | תיקון רעש עיגול בתשואות מחושבות עבר בדיקה דרך המנוע ושחזור ראיות. | 1795 |
| [#1781](https://github.com/TauricResearch/TradingAgents/pull/1781) | P0 | memory | [covered_with_caveat](https://github.com/MaorBuskila/TradingAgents/pull/4) | שמירה לפי סימול כבר קיימת. בשחזור יש כפילויות ביומן הגולמי. כלי סינון מבודד בלבד. |  |
| [#1768](https://github.com/TauricResearch/TradingAgents/pull/1768) | P0 | risk | [verified_overlay](https://github.com/MaorBuskila/TradingAgents/pull/10) | היטל סופי מונע חריגות זעירות מהתקרה. אין ראיה לחריגה גדולה בגרסה הנעולה. |  |
| [#1694](https://github.com/TauricResearch/TradingAgents/pull/1694) | P0 | fundamentals | [covered](https://github.com/MaorBuskila/TradingAgents/pull/10) | DCF מחשב תזרים מדוחות. לבדוק אזהרת ריבית בהיוון ישיר. |  |
| [#1686](https://github.com/TauricResearch/TradingAgents/pull/1686) | P0 | technical | [covered](https://github.com/MaorBuskila/TradingAgents/pull/3) | חלונות מלאים כבר נאכפים ב־TypeScript. לדלג על תיקוני Python לנושא הזה. | 1682 |
| [#1682](https://github.com/TauricResearch/TradingAgents/pull/1682) | P0 | technical | [covered](https://github.com/MaorBuskila/TradingAgents/pull/3) | חלונות מלאים כבר נאכפים ב־TypeScript. לדלג על תיקוני Python לנושא הזה. | 1686 |
| [#1664](https://github.com/TauricResearch/TradingAgents/pull/1664) | P0 | fundamentals | [provider_unverified](https://github.com/MaorBuskila/TradingAgents/pull/10) | ספק מרוחק בוחר תגי הכנסה. טרם אומת מול דיווח בנק. |  |
| [#1661](https://github.com/TauricResearch/TradingAgents/pull/1661) | P0 | fundamentals | [covered](https://github.com/MaorBuskila/TradingAgents/pull/10) | הפרדה בין דוחות שנתיים ורבעוניים אומתה בספק מדומה. |  |
| [#1638](https://github.com/TauricResearch/TradingAgents/pull/1638) | P0 | risk | [verified_overlay](https://github.com/MaorBuskila/TradingAgents/pull/10) | הסרת מחירי יעד לא סופיים עם הסבר. |  |
| [#1635](https://github.com/TauricResearch/TradingAgents/pull/1635) | P0 | backtest | [verified_overlay](https://github.com/MaorBuskila/TradingAgents/pull/10) | מחיר לא סופי מסומן כחסר בלי להזיז תאריכים. |  |
| [#1504](https://github.com/TauricResearch/TradingAgents/pull/1504) | P0 | data | [verified_overlay](https://github.com/MaorBuskila/TradingAgents/pull/10) | סימון שורות ללא סגירה ללא הנחת חג. |  |
| [#1479](https://github.com/TauricResearch/TradingAgents/pull/1479) | P0 | backtest | [covered](https://github.com/MaorBuskila/TradingAgents/pull/10) | היומן המלא נשמר. מגבלת התצוגה והחידוש הודמו. |  |
| [#1806](https://github.com/TauricResearch/TradingAgents/pull/1806) | P1 | engine | triage | כלי עדכון התוכנית חסר ללא תתי־סוכנים, חלופה ל־#1805 | 1805 |
| [#1805](https://github.com/TauricResearch/TradingAgents/pull/1805) | P1 | engine | triage | התאמת כלי התכנון להוראות המודל, חלופה ל־#1806 | 1806 |
| [#1801](https://github.com/TauricResearch/TradingAgents/pull/1801) | P1 | security | triage | עדכון אבטחה לתלות עקיפה, לבדוק תחולה מול #1789 | 1789 |
| [#1789](https://github.com/TauricResearch/TradingAgents/pull/1789) | P1 | security | triage | תיקון תלות cross-spawn חופף ל־#1801 | 1801 |
| [#1786](https://github.com/TauricResearch/TradingAgents/pull/1786) | P1 | engine | triage | שחרור מצב תפוס ומשאבים אחרי חריגה למניעת תקיעת הרצות |  |
| [#1780](https://github.com/TauricResearch/TradingAgents/pull/1780) | P1 | evidence | lab | חשיפת מקור לכל כתבה מאפשרת לבדוק אסמכתאות |  |
| [#1777](https://github.com/TauricResearch/TradingAgents/pull/1777) | P1 | evidence | triage | התרעה על ציטוטים שאינם קיימים בתוצאות |  |
| [#1767](https://github.com/TauricResearch/TradingAgents/pull/1767) | P1 | engine | triage | קבלת שמות סטטוס מקובלים יכולה לצמצם ניסיונות חוזרים |  |
| [#1711](https://github.com/TauricResearch/TradingAgents/pull/1711) | P1 | security | triage | לבדוק תחולת הקשחת נתיבי קבצים ב־Python בנפרד מהרחבת המטבעות |  |
| [#1700](https://github.com/TauricResearch/TradingAgents/pull/1700) | P1 | evaluation | lab | מדידת מובהקות מסייעת להבחין בין הצלחה מקרית ליתרון עקבי | 1644, 1636 |
| [#1684](https://github.com/TauricResearch/TradingAgents/pull/1684) | P1 | news | triage | כיסוי כל נושאי החדשות ומניעת התאמה לטיקר שגוי. חופף ל־1681. | 1681 |
| [#1681](https://github.com/TauricResearch/TradingAgents/pull/1681) | P1 | news | triage | מיקוד החיפוש בביטוי מלא. לבדוק אם 1684 מכסה. | 1684 |
| [#1680](https://github.com/TauricResearch/TradingAgents/pull/1680) | P1 | llm | triage | שימור ארגומנטים במספר קריאות כלים באותו סבב. |  |
| [#1671](https://github.com/TauricResearch/TradingAgents/pull/1671) | P1 | news | triage | בדיקת זמינות חדשות אם נעשה שימוש ב־yfinance. |  |
| [#1659](https://github.com/TauricResearch/TradingAgents/pull/1659) | P1 | agents | triage | מניעת סיווג שגוי של דירוגים בשפות שונות. |  |
| [#1656](https://github.com/TauricResearch/TradingAgents/pull/1656) | P1 | news | triage | חלופה בעת כשל בחדשות Yahoo. חופף ל־1649. | 1649 |
| [#1651](https://github.com/TauricResearch/TradingAgents/pull/1651) | P1 | macro | triage | אימות מזהי סדרות FRED ומיפוי תשואת שלושה חודשים. |  |
| [#1649](https://github.com/TauricResearch/TradingAgents/pull/1649) | P1 | news | triage | גיבוי בחיפוש Yahoo לכשל בעדכון חדשות. חופף ל־1656. | 1656 |
| [#1640](https://github.com/TauricResearch/TradingAgents/pull/1640) | P1 | agents | triage | תיקון הרצות חוזרות של REVIEW. לבודד משינויי ספקים. |  |
| [#1637](https://github.com/TauricResearch/TradingAgents/pull/1637) | P1 | technical | triage | בידוד כשל באינדיקטור יחיד משאר התוצאות. |  |
| [#1634](https://github.com/TauricResearch/TradingAgents/pull/1634) | P1 | backtest | triage | תיקון ספירת החלטות REVIEW ממתינות. |  |
| [#1629](https://github.com/TauricResearch/TradingAgents/pull/1629) | P1 | cost | triage | הגבלת עסקאות בעלי עניין למניעת חריגה מחלון ההקשר. |  |
| [#1627](https://github.com/TauricResearch/TradingAgents/pull/1627) | P1 | security | triage | אימות נתיב וסוג קובץ תיק אם הנתיב המקומי קיים. |  |
| [#1622](https://github.com/TauricResearch/TradingAgents/pull/1622) | P1 | cost | triage | עצירה מוקדמת בהיעדר מחירי חובה חוסכת הרצות סרק. |  |
| [#1612](https://github.com/TauricResearch/TradingAgents/pull/1612) | P1 | backtest | lab | אימות חתימת קלט לפני שימוש בתוצאות שמורות. כבר נבדק במעבדה. |  |
| [#1590](https://github.com/TauricResearch/TradingAgents/pull/1590) | P1 | data | triage | יישור תאריך חלון חי עם אזור הזמן של ההרצה. |  |
| [#1552](https://github.com/TauricResearch/TradingAgents/pull/1552) | P1 | llm | triage | התאוששות מניתוק תשובה. לבדוק מניעת כפל קריאות. | 1074, 1658 |
| [#1408](https://github.com/TauricResearch/TradingAgents/pull/1408) | P1 | data | triage | בידוד כשלים בנתוני שוק ובכלים. לבחון בנפרד מאבחון CLI. |  |
| [#1406](https://github.com/TauricResearch/TradingAgents/pull/1406) | P1 | fundamentals | lab | שווי היסטורי מותאם לפיצולים. נדרש אימות החיבור למומחה. |  |
| [#1074](https://github.com/TauricResearch/TradingAgents/pull/1074) | P1 | engine | triage | ניסיון חוזר מוגבל בתגובה פגומה עשוי למנוע אובדן הרצה ויש לבדוק כפילות קריאות | 1552, 1658 |
| [#878](https://github.com/TauricResearch/TradingAgents/pull/878) | P1 | engine | triage | הפרדת הוראות קבועות מהקשר משתנה עשויה לחסוך טוקנים ויש למדוד בתשתית שלנו | 1281, 1136 |
| [#813](https://github.com/TauricResearch/TradingAgents/pull/813) | P1 | observability | triage | שיוך טוקנים לכל מודל מאפשר בקרה על צריכה בהרצה משולבת |  |
| [#1816](https://github.com/TauricResearch/TradingAgents/pull/1816) | P2 | technical | blocked | דורש בדיקת תאימות TA-Lib לסביבת ההרצה |  |
| [#1782](https://github.com/TauricResearch/TradingAgents/pull/1782) | P2 | data | lab | מקור CFTC ללא מפתח דורש אימות מועד פרסום |  |
| [#1774](https://github.com/TauricResearch/TradingAgents/pull/1774) | P2 | llm | triage | תמיכת Responses API דורשת בדיקת התאמה ללקוח הקיים ול־#1716 | 1716 |
| [#1772](https://github.com/TauricResearch/TradingAgents/pull/1772) | P2 | performance | triage | הפחתת הקצאות בעיבוד נתוני Yahoo אם המסלול בשימוש |  |
| [#1699](https://github.com/TauricResearch/TradingAgents/pull/1699) | P2 | backtest | triage | סימולציית תיק על דירוגים דורשת התאמת תלות Python. |  |
| [#1674](https://github.com/TauricResearch/TradingAgents/pull/1674) | P2 | tests | triage | בדיקות תקינות ונרמול של סימולי מניות. |  |
| [#1658](https://github.com/TauricResearch/TradingAgents/pull/1658) | P2 | llm | triage | ניסיון חוזר בפלט ריק עלול להוסיף עלות. | 1074, 1552 |
| [#1653](https://github.com/TauricResearch/TradingAgents/pull/1653) | P2 | storage | triage | הגנת גיבויים בניקוי מקומי של נקודות שחזור. |  |
| [#1644](https://github.com/TauricResearch/TradingAgents/pull/1644) | P2 | backtest | triage | מבחן ערבוב דירוגים חופף ל־1700 ול־1636. | 1700, 1636 |
| [#1636](https://github.com/TauricResearch/TradingAgents/pull/1636) | P2 | backtest | triage | מדידת מובהקות מול דירוגים אקראיים. להשוות ל־1700 ול־1644. | 1700, 1644 |
| [#1620](https://github.com/TauricResearch/TradingAgents/pull/1620) | P2 | agents | triage | התאמת אופק ההחזקה והערכה לפרופיל המשקיע. | 673 |
| [#1619](https://github.com/TauricResearch/TradingAgents/pull/1619) | P2 | data | triage | סריקה קלה של רשימת מעקב. לבדוק חפיפה לסריקה הקיימת. |  |
| [#1545](https://github.com/TauricResearch/TradingAgents/pull/1545) | P2 | macro | triage | הוספת סדרות מאקרו להשוואה בין מדינות. |  |
| [#1530](https://github.com/TauricResearch/TradingAgents/pull/1530) | P2 | llm | triage | כוונון מאמץ וזמני המתנה בספקים תואמים. |  |
| [#1513](https://github.com/TauricResearch/TradingAgents/pull/1513) | P2 | agents | triage | הפרדת המלצה למחזיק קיים מהערכת מועמד חדש. |  |
| [#1281](https://github.com/TauricResearch/TradingAgents/pull/1281) | P2 | cost | triage | בדיקת חיסכון באמצעות מטמון לקידומת משותפת לדיונים. | 878, 1136 |
| [#1087](https://github.com/TauricResearch/TradingAgents/pull/1087) | P2 | learning | lab | יחס הפתעה כבר נבדק כמודול ויש לאמת מול היומן |  |
| [#835](https://github.com/TauricResearch/TradingAgents/pull/835) | P2 | fundamentals | triage | לוח דוחות והפתעות מחייבים אימות תאריכי פרסום וחגים לפני בדיקה היסטורית |  |
| [#794](https://github.com/TauricResearch/TradingAgents/pull/794) | P2 | data | triage | ספק חלופי למחירי שוק מחייב אימות מכסה ורישיון |  |
| [#673](https://github.com/TauricResearch/TradingAgents/pull/673) | P2 | agents | triage | הגדרת אופק השקעה מתאימה לניתוח לפי טווחים ומצריכה בדיקת עקביות | 1620 |
| [#584](https://github.com/TauricResearch/TradingAgents/pull/584) | P2 | technical | triage | פרשנות מובנית לאינדיקטורים דורשת השוואה להחלטות הקיימות |  |
| [#401](https://github.com/TauricResearch/TradingAgents/pull/401) | P2 | engine | triage | ניתוב מודלים לפי תפקיד עשוי לחסוך עלות בכפוף לתמיכת המנוע | 1455 |
| [#1809](https://github.com/TauricResearch/TradingAgents/pull/1809) | P3 | agents | mapped | אישור ידני לקריאות כלים עשוי לעכב הרצות מתוזמנות |  |
| [#1720](https://github.com/TauricResearch/TradingAgents/pull/1720) | P3 | research | triage | אין תיאור, לפי שמות הקבצים זו פלטפורמת מחקר רחבה ב־Python |  |
| [#1716](https://github.com/TauricResearch/TradingAgents/pull/1716) | P3 | llm | triage | לבחון חפיפה ל־#1774 לפני התאמת ספק | 1774 |
| [#1698](https://github.com/TauricResearch/TradingAgents/pull/1698) | P3 | cost | triage | חסר תיאור של חיסכון צפוי ושל שיטת המדידה. |  |
| [#1607](https://github.com/TauricResearch/TradingAgents/pull/1607) | P3 | cost | triage | בחירת רמת שירות API רלוונטית רק לספקים תומכים. |  |
| [#1455](https://github.com/TauricResearch/TradingAgents/pull/1455) | P3 | llm | triage | הגדרת מודל וספק לכל צוות דורשת בקרה על עלויות. | 401 |
| [#1452](https://github.com/TauricResearch/TradingAgents/pull/1452) | P3 | agents | triage | הפרדת הנחיות מהקוד דורשת אימות שימור לוגיקת Maor. |  |
| [#1404](https://github.com/TauricResearch/TradingAgents/pull/1404) | P3 | agents | triage | קיצור דיון בעזרת שופט חיצוני דורש בדיקת איכות ועלות. |  |
| [#1082](https://github.com/TauricResearch/TradingAgents/pull/1082) | P3 | agents | triage | אומדני הסתברות וסיכון דורשים כיול היסטורי לפני שינוי החלטות |  |
| [#956](https://github.com/TauricResearch/TradingAgents/pull/956) | P3 | data | triage | חיפוש חדשות בגוגל דורש בדיקת אמינות המקורות ותאימות לענן |  |
| [#513](https://github.com/TauricResearch/TradingAgents/pull/513) | P3 | agents | triage | הנחיות מותאמות להרצה מצריכות בקרת שינויים ושחזור |  |
| [#359](https://github.com/TauricResearch/TradingAgents/pull/359) | P3 | agents | triage | הזרקת כללי פקטורים ידניים משנה את הניתוח ויש לבודד אותה |  |
| [#302](https://github.com/TauricResearch/TradingAgents/pull/302) | P3 | learning | triage | הערכת עקביות החלטות דורשת ניסוי נפרד ותלות ב־ACE |  |
| [#1819](https://github.com/TauricResearch/TradingAgents/pull/1819) | P4 | deps | triage | עדכון עשר תלויות יחד מצריך בדיקת תאימות מדורגת |  |
| [#1818](https://github.com/TauricResearch/TradingAgents/pull/1818) | P4 | ci | triage | שינוי קטן בהעלאת תוצרי GitHub Pages |  |
| [#1814](https://github.com/TauricResearch/TradingAgents/pull/1814) | P4 | docs | triage | שיפור ניווט במסמך ההתחלה |  |
| [#1769](https://github.com/TauricResearch/TradingAgents/pull/1769) | P4 | llm | triage | הגדרות למודל MiniMax שאינו נדרש כרגע |  |
| [#1762](https://github.com/TauricResearch/TradingAgents/pull/1762) | P4 | ui | mapped | ממשק מקומי חופף לאתר הקיים |  |
| [#1717](https://github.com/TauricResearch/TradingAgents/pull/1717) | P4 | ui | triage | ממשק Render דורש סביבת אירוח אחרת |  |
| [#1714](https://github.com/TauricResearch/TradingAgents/pull/1714) | P4 | llm | triage | ספק LLMTR אינו נדרש למסלול הקיים |  |
| [#1713](https://github.com/TauricResearch/TradingAgents/pull/1713) | P4 | review | triage | חסר תיאור, 102 קבצים כולל יומני צוות מצריכים בירור ידני |  |
| [#1670](https://github.com/TauricResearch/TradingAgents/pull/1670) | P4 | research | triage | נדרש בירור ידני של התאמת Surge Zone Lab ב־Python על בסיס שמות הקבצים. |  |
| [#1645](https://github.com/TauricResearch/TradingAgents/pull/1645) | P4 | llm | triage | הגדרת מפתח ישירה אינה נדרשת במסלול הסודות הקיים. |  |
| [#1632](https://github.com/TauricResearch/TradingAgents/pull/1632) | P4 | config | triage | הגדרת ספקים דרך משתני סביבה מיועדת לגרסת Python. |  |
| [#1618](https://github.com/TauricResearch/TradingAgents/pull/1618) | P4 | cli | triage | טיפול בהעדפות מקומיות פגומות ב־CLI. |  |
| [#1611](https://github.com/TauricResearch/TradingAgents/pull/1611) | P4 | cli | triage | אבחון כשל שמירת דוח דרך CLI. |  |
| [#1610](https://github.com/TauricResearch/TradingAgents/pull/1610) | P4 | tests | triage | ניידות בדיקת מטמון yfinance בין מערכות הפעלה. |  |
| [#1136](https://github.com/TauricResearch/TradingAgents/pull/1136) | P4 | llm | triage | מטמון ומרווח טוקנים ספציפיים ל־Anthropic תלויים בתמיכת הספק | 878, 1281 |
| [#941](https://github.com/TauricResearch/TradingAgents/pull/941) | P4 | docs | triage | הנחיות תרומה ובדיקות יכולות לשמש דוגמה לנוהל פנימי |  |
| [#940](https://github.com/TauricResearch/TradingAgents/pull/940) | P4 | docs | triage | תיעוד ההבדל בין מועד הנתונים לידע המודל רלוונטי לשחזור בדיקות |  |
| [#581](https://github.com/TauricResearch/TradingAgents/pull/581) | P4 | reporting | triage | בחירת עמודות בדוחות היא שיפור תצוגה |  |
| [#1773](https://github.com/TauricResearch/TradingAgents/pull/1773) | Ignore | data | deferred | הרחבת שוק הודו מחוץ לכיסוי הנוכחי |  |
| [#1683](https://github.com/TauricResearch/TradingAgents/pull/1683) | Ignore | llm | deferred | דורש מנוי Claude וסביבת CLI. | 806, 812 |
| [#1648](https://github.com/TauricResearch/TradingAgents/pull/1648) | Ignore | storage | deferred | לפי התיאור מנגנון כתיבת היומן הישן הוחלף ב־TypeScript. |  |
| [#1647](https://github.com/TauricResearch/TradingAgents/pull/1647) | Ignore | data | deferred | לפי התיאור אימות טווח הסתברויות כבר קיים ב־TypeScript. |  |
| [#1646](https://github.com/TauricResearch/TradingAgents/pull/1646) | Ignore | data | deferred | לפי התיאור בדיקת מבנה התוצאות כבר קיימת ב־TypeScript. |  |
| [#1641](https://github.com/TauricResearch/TradingAgents/pull/1641) | Ignore | data | deferred | ספק חוזי קריפטו מחוץ לכיסוי. |  |
| [#1633](https://github.com/TauricResearch/TradingAgents/pull/1633) | Ignore | llm | deferred | התאמת OpenRouter למודלי Claude מחוץ למסלול הנוכחי. |  |
| [#1626](https://github.com/TauricResearch/TradingAgents/pull/1626) | Ignore | news | deferred | מקורות למניות הודיות מחוץ לכיסוי הנוכחי. |  |
| [#1623](https://github.com/TauricResearch/TradingAgents/pull/1623) | Ignore | llm | deferred | כותרת לספק OpenCode Go שאינו במסלול. |  |
| [#1617](https://github.com/TauricResearch/TradingAgents/pull/1617) | Ignore | llm | deferred | שינוי בורר דגמי Claude בממשק מקומי. |  |
| [#1579](https://github.com/TauricResearch/TradingAgents/pull/1579) | Ignore | cli | deferred | איתור דגמים בשרת מקומי מחוץ לארכיטקטורת הענן. |  |
| [#1574](https://github.com/TauricResearch/TradingAgents/pull/1574) | Ignore | llm | deferred | פלט מובנה למודלי Claude דרך LangChain. |  |
| [#1494](https://github.com/TauricResearch/TradingAgents/pull/1494) | Ignore | ui | deferred | ממשק Streamlit נפרד ללא פירוט נוסף. |  |
| [#1183](https://github.com/TauricResearch/TradingAgents/pull/1183) | Ignore | data | deferred | נתוני Eastmoney למניות סין מחוץ ליקום הנוכחי |  |
| [#1121](https://github.com/TauricResearch/TradingAgents/pull/1121) | Ignore | llm | deferred | ספק MiMo אינו משמש במנוע הנוכחי |  |
| [#1109](https://github.com/TauricResearch/TradingAgents/pull/1109) | Ignore | data | deferred | מניות סין מחוץ ליקום הנוכחי וחפיפה ל־1067 | 1067 |
| [#1067](https://github.com/TauricResearch/TradingAgents/pull/1067) | Ignore | data | deferred | כיסוי מניות סין באמצעות AKShare מחוץ ליקום הנוכחי | 1109 |
| [#1003](https://github.com/TauricResearch/TradingAgents/pull/1003) | Ignore | tooling | deferred | משגר Windows מקומי אינו נדרש בענן |  |
| [#812](https://github.com/TauricResearch/TradingAgents/pull/812) | Ignore | llm | deferred | דורש לקוחות CLI מקומיים וחופף ל־806 | 806, 1683 |
| [#806](https://github.com/TauricResearch/TradingAgents/pull/806) | Ignore | llm | deferred | תלוי בלקוח CLI מקומי מחובר | 812, 1683 |
| [#731](https://github.com/TauricResearch/TradingAgents/pull/731) | Ignore | llm | deferred | ספק Copilot אינו חלק מסביבת ההפעלה הנוכחית |  |
| [#702](https://github.com/TauricResearch/TradingAgents/pull/702) | Ignore | data | deferred | ספק החדשות מצריך אירוח שרת SearXNG |  |
| [#667](https://github.com/TauricResearch/TradingAgents/pull/667) | Ignore | tooling | deferred | בדיקת Ollama מקומי אינה נדרשת בענן |  |
