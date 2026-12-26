import '@angular/compiler'
import {Component,signal,computed} from '@angular/core'
import {bootstrapApplication} from '@angular/platform-browser'
import config from './settings.json'
import {demo,save,csv,historyList,readReport,submit,downloadExample} from './data.js'

@Component({
  standalone:true,
  selector:'app-root',
  template:`
    <header><strong><i>◩</i> {{config.name}}</strong><span class="pill">{{demo?'Synthetic examples':'Connected API'}} · Angular</span>
    <button (click)="sample()">Sample CSV ↓</button></header>
    <h1>{{config.title}}</h1>
    @if(demo){
      <p>Explore precomputed reports. Run the API locally to analyze your own data.</p>
    } @else {
      <form (submit)="run($event)">
        <label>CSV · blank uses sample<input type="file" name="trace" accept=".csv"></label>
        <label>{{config.setting}}<input name="setting" type="number" [min]="config.min" [max]="config.max" [step]="config.step" [value]="config.default" required></label>
        <label>Run name<input required name="label" maxlength="80" value="Cruise control"></label><label>Hold (ms)<input type="number" min="1" max="60000" required value="800" name="hold"></label>
        <button class="primary" [disabled]="busy()">{{busy()?'Analyzing…':'Run analysis'}}</button>
      </form>
    }
    @if(error()){<p role="alert">{{error()}}</p>}
    @if(report();as data){
      <div class="row panel">
        <label>Saved reports<select [value]="id()" (change)="open(+$any($event.target).value)">
          @for(run of runs();track run.id){
            <option [value]="run.id" [selected]="run.id===id()">#{{run.id}} · {{run.name || run.utc}} · {{run.verdict || run.setting}}</option>
          }
        </select></label>
        <small>{{config.setting}} · {{data.setting ?? data.tolerance}}</small>
        <button (click)="download()">JSON report ↓</button>
      </div>
      <div class="kpis">
  <div><small>Verdict · {{data.holdMs}} ms hold</small><b [class.bad]="data.result.verdict==='FAIL'">{{data.result.verdict}}</b></div>
  <div><small>RMSE (km/h)</small><b>{{data.result.rmse}}</b></div>
  <div><small>Sustained failures</small><b>{{events().length}}</b></div>
  <div><small>Time in failures</small><b>{{failedMs()/1000}} s</b></div>
</div>
<article>
  <div class="row"><h2>{{data.name}}</h2><nav>
    <button [class.active]="!errorMode()" (click)="errorMode.set(false)">Speed</button>
    <button [class.active]="errorMode()" (click)="errorMode.set(true)">Absolute error</button>
  </nav></div>
  <p>{{errorMode()?'Error (blue) vs tolerance (dashed)':'Measured speed (blue) vs target (dashed)'}} · km/h · Shaded bands indicate sustained failures.</p>
  <svg viewBox="0 0 960 240" aria-label="Telemetry over time" (click)="jump($event)">
    @for(tick of [0,1,2,3,4];track tick){
      <path [attr.d]="'M48 '+(205-tick*45)+'H920'" stroke="#dbe4ee"/>
      <text x="0" [attr.y]="210-tick*45" fill="#5a6881" font-size="13">{{max()*tick/4}}</text>
      <text [attr.x]="35+tick*218" y="232" fill="#5a6881" font-size="13">{{tick*data.result.durationMs/4000}}s</text>
    }
    @for(e of events();track e.startMs){<rect [attr.x]="x(e.startMs)" y="25" [attr.width]="x(e.endMs)-x(e.startMs)" height="180" fill="#e9563226"/>}
    <polyline [attr.points]="lines()[0]" stroke="#1468db" stroke-width="3" fill="none"/>
    <polyline [attr.points]="lines()[1]" stroke="#263347" stroke-width="1.5" stroke-dasharray="6 4" fill="none"/>
    <line [attr.x1]="x(point()[0])" [attr.x2]="x(point()[0])" y1="22" y2="205" stroke="#112032"/>
  </svg>
  <input type="range" min="0" [max]="data.result.samples.length-1" [value]="index()" (input)="index.set(+$any($event.target).value)" aria-label="Inspect sample">
  <output>{{point()[0]}} ms · Target {{point()[1]}} · Measured {{point()[2]}} · Absolute error {{difference()}} km/h</output>
</article>
<article>
  <div class="row"><h2>Failure intervals</h2>
  <button (click)="exportRows()">Export events CSV</button></div>
  @if(events().length===0){<p>No sustained deviations under this rule.</p>}
  @else{
    <div class="scroll"><table><thead><tr><th>Inspect</th><th>End</th><th>Duration</th><th>Peak error</th></tr></thead>
    <tbody>@for(e of events();track e.startMs){
      <tr><td><button (click)="atTime(e.startMs)">{{e.startMs}} ms</button></td><td>{{e.endMs}} ms</td><td>{{e.endMs-e.startMs}} ms</td><td>{{e.peakKmh}} km/h</td></tr>
    }</tbody></table></div>
  }
</article>

    }
  `
})
class Workspace {
  config=config
  demo=demo
  sample=downloadExample
  id=signal(0)
  runs=signal<any[]>([])
  report=signal<any>(null)
  busy=signal(false)
  error=signal('')
  private ticket=0
  constructor(){this.refresh().catch(e=>this.error.set(e.message))}
  async refresh(id?:number){
    const runs=await historyList()
    this.runs.set(runs)
    if(runs.length)await this.open(id??runs[0].id)
  }
  async open(id:number){
    const version=++this.ticket
    try{
      const data=await readReport(id)
      if(version!==this.ticket)return
      this.error.set('')
      this.id.set(id)
      this.report.set(data)
      this.reset()
    }catch(e:any){this.error.set(e.message)}
  }
  async run(event:Event){
    event.preventDefault()
    const fields=(event.currentTarget as HTMLFormElement).elements as any
    this.busy.set(true)
    try{
      const r=await submit(fields.trace.files[0],+fields.setting.value,fields.label?.value.trim(),+fields.hold?.value)
      await this.refresh(r.id)
    }catch(e:any){this.error.set(e.message)}
    finally{this.busy.set(false)}
  }
  download(){save(JSON.stringify(this.report(),null,2),'report-'+this.id()+'.json','application/json')}
    index=signal(0)
  errorMode=signal(false)
  events=computed(()=>this.report().result.events)
  failedMs=computed(()=>this.events().reduce((t:number,e:any)=>t+e.endMs-e.startMs,0))
  samples=computed(()=>this.report().result.samples)
  point=computed(()=>this.samples()[this.index()])
  difference=computed(()=>Math.abs(this.point()[2]-this.point()[1]).toFixed(2))
  reset(){this.index.set(0);this.errorMode.set(false)}
  x(t:number){return 48+872*(t-this.samples()[0][0])/this.report().result.durationMs}
  series=computed(()=>this.samples().map(([t,a,b]:number[])=>this.errorMode()?[t,Math.abs(a-b),this.report().tolerance]:[t,b,a]))
  max=computed(()=>Math.max(4,Math.ceil(Math.max(...this.series().map((r:number[])=>Math.max(r[1],r[2])))/4)*4))
  lines=computed(()=>[1,2].map(k=>this.series().map((r:number[])=>this.x(r[0])+','+(205-180*r[k]/this.max())).join(' ')))
  jump(event:MouseEvent){
    const svg=event.currentTarget as SVGSVGElement
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
    this.atTime(this.samples()[0][0]+(p.x-48)/872*this.report().result.durationMs)
  }
  atTime(t:number){
    const rows=this.samples()
    let low=0,high=rows.length-1
    while(low<high){
      const mid=(low+high)>>1
      if(rows[mid][0]<t) low=mid+1
      else high=mid
    }
    this.index.set(low>0 && t-rows[low-1][0]<rows[low][0]-t ? low-1 : low)
  }
  exportRows(){
    csv(['start_ms','end_ms','duration_ms','peak_kmh'],this.events().map((e:any)=>[e.startMs,e.endMs,e.endMs-e.startMs,e.peakKmh]))
  }

}
bootstrapApplication(Workspace).catch(console.error)
