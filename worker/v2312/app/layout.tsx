import type {Metadata} from 'next'
import './panel.css'
import './study.css'
import './research13.css'
export const metadata:Metadata = {
  title:'TradingAgents Dev · בדיקת כיסוי מניות',
  description:'500 נרות יומיים לכל מניה, נתוני מחקר ומעקב יומי אחר 50 מניות ב־Alpaca.',
  robots:{index:false,follow:false},
  icons:{icon:'/favicon.svg'},
}
export default function RootLayout({children}:{children:React.ReactNode}){
  return <html lang="he" dir="rtl"><body>{children}</body></html>
}
