import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {HistoricalStudy} from './app/Study'
import './app/study.css'
function BrowserReview({day,entries,series}){
 const [selected,select]=useState(0)
 const entry=entries[selected]
 return <main>
  <h1>מחקר יומי · <bdi>{day}</bdi></h1>
  <nav>{entries.map(({symbol},i)=><button key={symbol} aria-pressed={i===selected} onClick={()=>select(i)}>{symbol}</button>)}</nav>
  <HistoricalStudy key={entry.symbol} daily={{day,reports:[entry]}} symbol={entry.symbol} series={series[selected]} expectedDay={day}/>
 </main>
}
createRoot(document.getElementById('app')).render(<BrowserReview {...JSON.parse(document.getElementById('payload').textContent)}/>)
