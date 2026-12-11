"use strict";

const {competitors:pins}=require("../../../../tests/network/benchmarks/competitors.json");
const roster=require("../../../../tests/network/benchmarks/roster.json");

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a,b)=>a-b);
    const mid = (sorted.length-1)/2;
    return (sorted[Math.floor(mid)]+sorted[Math.ceil(mid)])/2;
}

function describe(values, minimumTailSamples = false) {
    if (!values.length) return null;
    if (!values.every(Number.isFinite)) throw Error("Invalid benchmark sample");
    const sorted=[...values].sort((a,b)=>a-b);
    const n=sorted.length,total=sorted.reduce((a,b)=>a+b,0),mean=total/n,center=median(sorted);
    const q=f=>sorted[Math.ceil(f*n)-1];
    const counts=new Map();
    for (const value of sorted) counts.set(value,(counts.get(value)??0)+1);
    const frequency=Math.max(...counts.values());
    return {n,total,mean,min:sorted[0],p10:q(.1),p25:q(.25),median:center,p75:q(.75),p90:q(.9),p95:minimumTailSamples&&n<20?null:q(.95),p99:minimumTailSamples&&n<100?null:q(.99),max:sorted.at(-1),
        sd:n>1?Math.sqrt(sorted.reduce((sum,x)=>sum+(x-mean)**2,0)/(n-1)):null,
        iqr:q(.75)-q(.25),meanad:sorted.reduce((sum,x)=>sum+Math.abs(x-mean),0)/n,
        mad:median(sorted.map(x=>Math.abs(x-center))),
        mode:frequency>1?[...counts].filter(([,count])=>count===frequency).map(([value])=>value):[],
        modeCount:frequency};
}

function palette(theme,ids,overrides={}) {
    const result={NetworkerBase:theme.base,NetworkerCandidate:theme.candidate};
    const used=new Set([theme.base,theme.candidate,...Object.values(overrides)].map(s=>s.toLowerCase()));
    const {hueStart,hueStep,saturation,lightness}=theme.seriesPalette;
    let offset=0;
    for (const id of ids) {
        if (Object.hasOwn(result,id)) continue;
        if (Object.hasOwn(overrides,id)) {result[id]=overrides[id];continue;}
        let color;
        for (;offset<360;offset++) {
            const hue=(hueStart+offset*hueStep)%360,l=lightness[offset%lightness.length]/100,a=saturation/100*Math.min(l,1-l);
            const rgb=[0,8,4].map(n=>{
                const k=(n+hue/30)%12;
                return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,"0");
            });
            const generated="#"+rgb.join("");
            if (!used.has(generated)) {color=generated;used.add(color);offset++;break;}
        }
        if (!color) throw Error("Benchmark palette exhausted");
        result[id]=color;
    }
    return result;
}

function makeModel(receipt,session) {
    const name=id=>({NetworkerBase:"Networker (source)",NetworkerCandidate:"Networker (candidate)",NetworkerBaseSchema:"Networker (source, schema)",NetworkerCandidateSchema:"Networker (candidate, schema)",RobloxRemoteEvent:"Roblox RemoteEvent"}[id]??roster.displayNames[id]??id);
    const bursts=new Map((session?.bursts??[]).map(row=>[row.id,row.workloads]));
    const unreliable=new Map((session?.unreliable??[]).map(row=>[row.id,row.workloads??[]]));
    const modern = receipt.fixtureVersion >= 5;
    const loads = new Map((session?.loads ?? []).map(row => [row.id,row]));
    const fullRtt = new Map((session?.rtt ?? []).map(row => [row.id,row.trials]));
    const caseRows = receipt.cases.map(row => ({...row, trials:fullRtt.get(row.id) ?? row.trials}));
    const rows=caseRows.map(row=>{
        const trials=row.trials.filter(trial=>Array.isArray(trial.values));
        const samples=trials.flatMap(trial=>trial.values.map(value=>value/1000));
        const rates=[16,64].map((messages,index)=>{
            const workload=bursts.get(row.id)?.[index];
            const values=workload?.rates??[];
            return {messages,attempted:workload?.attempted??0,completed:workload?.completed??0,
                median:workload?.medianEchoesPerSecond??null,values,stats:describe(values),delivery:workload?.delivery};
        });
        const echoes=unreliable.get(row.id)??[];
        return {id:row.id,name:name(row.id),status:row.status,trials:trials.length,failedAt:row.trials.find(trial=>trial.error)?.trial??null,
            samples,stats:describe(samples,receipt.fixtureVersion>=7),rates,load:loads.get(row.id),
            unreliable:{sent:echoes.reduce((s,x)=>s+x.sent,0),echoed:echoes.reduce((s,x)=>s+x.echoed,0)}};
    });
    const source=rows.find(row=>row.id==="NetworkerBase"),candidate=rows.find(row=>row.id==="NetworkerCandidate");
    const self=rows.filter(row=>row===source||row===candidate).sort((a,b)=>a.id.localeCompare(b.id));
    const competitors=rows.filter(row=>row!==source).sort((a,b)=>modern ? a.name.localeCompare(b.name) : (a.stats?.p99??Infinity)-(b.stats?.p99??Infinity)||a.name.localeCompare(b.name));
    const baseTrials=new Map((caseRows.find(row=>row.id==="NetworkerBase")?.trials??[]).filter(t=>t.values).map(t=>[t.trial,median(t.values)]));
    const paired=(caseRows.find(row=>row.id==="NetworkerCandidate")?.trials??[]).filter(t=>t.values&&baseTrials.has(t.trial)).map(t=>({block:t.trial,differenceMs:(median(t.values)-baseTrials.get(t.trial))/1000}));
    return {rows,self,competitors,source,candidate,paired,modern,fixtureVersion:receipt.fixtureVersion,profile:session?.execution?.profile,initializationProbe:session?.initializationProbe,medianDifferenceMs:median(paired.map(p=>p.differenceMs))};
}

function histogram(samples,lo,hi,step) {
    const size=Math.round((hi-lo)/step),counts=Array(size).fill(0);
    for (const value of samples) if (value>=lo&&value<=hi) counts[Math.min(size-1,Math.floor((value-lo)/step))]++;
    return {counts,points:[...counts.map((count,i)=>[lo+i*step,count]),[hi,0]]};
}

function bounds(model) {
    const samples=model.rows.flatMap(row=>row.samples);
    const max=Math.max(1,...samples),fullStep=max>500?Math.ceil(max/100/5)*5:5;
    const hi=Math.ceil(max/fullStep)*fullStep;
    const center=model.candidate?.stats?.median??median(samples)??0;
    const zoomCenter=Math.round(center/5)*5;
    const lo=Math.max(0,zoomCenter-5);
    return [[0,hi,fullStep],[lo,lo+10,.25]];
}

function chartOptions(model,theme,colors) {
    const widths=theme.width,charts={};
    const title=(text,subtext,left=24,top=12)=>({text,subtext,left,top,textStyle:{color:theme.foreground,fontSize:18},subtextStyle:{color:theme.muted,fontSize:12}});
    const base=(heading,subheading)=>({animation:false,backgroundColor:"transparent",textStyle:{fontFamily:theme.fontFamily,fontSize:12,color:theme.foreground},
        title:[title(heading,subheading)],grid:[],xAxis:[],yAxis:[],series:[]});
    const axis={axisLabel:{color:theme.muted},axisLine:{lineStyle:{color:theme.border}},splitLine:{lineStyle:{color:theme.border,opacity:.55}},axisTick:{show:false}};
    const bins=bounds(model);
    const selfRows=model.self.filter(row=>row.stats);
    const competitors=model.competitors.filter(row=>row.stats);
    function panel(opt,b,rows,grid,showY,topLabel,peak) {
        const index=opt.grid.length,[lo,hi,step]=b;
        opt.grid.push(grid);
        opt.xAxis.push({...axis,gridIndex:index,type:"value",min:lo,max:hi,splitNumber:4,axisLabel:{...axis.axisLabel,show:true,formatter:v=>String(Number(v.toFixed(2)))},name:topLabel?"RTT (ms)":"",nameLocation:"middle",nameGap:27});
        opt.yAxis.push({...axis,gridIndex:index,type:"value",min:0,max:peak,splitNumber:4,axisLabel:{...axis.axisLabel,show:showY},splitLine:{show:showY,lineStyle:axis.splitLine.lineStyle}});
        for (const row of rows) {
            const points=histogram(row.samples,...b).points;
            opt.series.push({name:row.name,type:"line",xAxisIndex:index,yAxisIndex:index,step:"end",showSymbol:false,symbol:"none",data:points,
                lineStyle:{color:colors[row.id],width:1.6,type:row.id==="NetworkerBase"?"dashed":"solid"},
                itemStyle:{color:colors[row.id]},areaStyle:{color:colors[row.id],opacity:.13},silent:true});
        }
    }
    if (selfRows.length) {
        const opt=base("Networker RTT frequency distribution","Observed sample counts");
        opt.legend={top:56,left:24,icon:"rect",data:selfRows.map(row=>row.name),textStyle:{color:theme.foreground}};
        for (const [j,b] of bins.entries()) {
            const left=64+j*460;
            opt.title.push({text:j?`${b[0]} to ${b[1]} ms (0.25 ms bins)`:`Full range (${b[2]} ms bins)`,left,top:90,textStyle:{fontSize:13,color:theme.foreground}});
            const peak=Math.ceil(Math.max(1,...selfRows.flatMap(row=>histogram(row.samples,...b).counts))/4)*4;
            panel(opt,b,selfRows,{left,top:122,width:378,height:157},true,true,peak);
        }
        charts["source-histogram"]={height:350,option:opt};
    }
    if (model.paired.length) {
        const opt=base("Paired latency change by trial","Candidate median minus source median (ms)");
        opt.grid={left:78,right:35,top:80,bottom:45};
        opt.xAxis={...axis,type:"category",data:model.paired.map(p=>`Trial ${p.block}`),axisLabel:{color:theme.foreground}};
        const limit=Math.max(.01,...model.paired.map(p=>Math.abs(p.differenceMs)))*1.25;
        opt.yAxis={...axis,type:"value",min:-limit,max:limit,axisLabel:{...axis.axisLabel,formatter:v=>String(Number(v.toFixed(3)))}};
        opt.series=[{type:"bar",data:model.paired.map(p=>({value:p.differenceMs,itemStyle:{color:p.differenceMs<=0?theme.candidate:theme.threshold}})),
            barMaxWidth:35,label:{show:true,position:"outside",color:theme.foreground,formatter:p=>(p.value>0?"+":"")+p.value.toFixed(3)}}];
        charts["source-paired"]={height:285,option:opt};
    }
    if (selfRows.length) {
        const opt=base("Reliable round-trip latency","Empirical cumulative distribution");
        opt.legend={top:55,left:24,icon:"rect",data:selfRows.map(row=>row.name),textStyle:{color:theme.foreground}};
        const hi=bins[0][1],tailMin=Math.max(0,Math.floor(Math.min(...selfRows.map(row=>row.stats.p90))/5)*5);
        for (const [i,[lo,lower]] of [[0,0],[tailMin,90]].entries()) {
            const left=64+i*460;
            opt.title.push({text:i?"Upper 10% of samples":"Full distribution",left,top:86,textStyle:{fontSize:13,color:theme.foreground}});
            opt.grid.push({left,top:117,width:378,height:170});
            opt.xAxis.push({...axis,gridIndex:i,type:"value",min:lo,max:hi,name:"RTT (ms)",nameLocation:"middle",nameGap:27});
            opt.yAxis.push({...axis,gridIndex:i,type:"value",min:lower,max:100,axisLabel:{...axis.axisLabel,formatter:"{value}%"}});
            for (const row of selfRows) {
                const sorted=[...row.samples].sort((a,b)=>a-b);
                opt.series.push({name:row.name,type:"line",xAxisIndex:i,yAxisIndex:i,step:"end",showSymbol:false,symbol:"none",
                    lineStyle:{color:colors[row.id],type:row.id==="NetworkerBase"?"dashed":"solid"},itemStyle:{color:colors[row.id]},
                    data:[[0,0],...sorted.map((v,j)=>[v,100*(j+1)/sorted.length]),[hi,100]]});
            }
        }
        charts["source-distribution"]={height:350,option:opt};
    }
    if (competitors.length) {
        const opt=base("Reliable RTT distributions","Common frequency scale within each column");
        const rowHeight=38,top=116,height=top+competitors.length*rowHeight+40;
        opt.graphic=[];
        const peaks=bins.map(b=>Math.ceil(Math.max(1,...competitors.flatMap(row=>histogram(row.samples,...b).counts))/10)*10);
        for (const [j,b] of bins.entries()) opt.title.push({text:j?`${b[0]} to ${b[1]} ms (0.25 ms bins)`:`Full range (${b[2]} ms bins)`,subtext:`0 to ${peaks[j]} samples per bin`,left:190+j*392,top:68,textStyle:{fontSize:13,color:theme.foreground},subtextStyle:{color:theme.muted,fontSize:11}});
        for (const [i,row] of competitors.entries()) {
            opt.graphic.push({type:"text",left:24,top:top+i*rowHeight+12,silent:true,style:{text:row.name+(row.status==="failed"?" (partial)":""),fill:theme.foreground,font: (row.id==="NetworkerCandidate"?"bold ":"")+"12px "+theme.fontFamily}});
            for (const [j,b] of bins.entries()) {
                const index=opt.grid.length;
                panel(opt,b,[row],{left:190+j*392,top:top+i*rowHeight,width:342,height:29},false,false,peaks[j]);
                opt.xAxis[index].axisLabel.show=i===competitors.length-1;
                opt.xAxis[index].splitLine={show:true,lineStyle:axis.splitLine.lineStyle};
                opt.yAxis[index].axisLine={show:false};
                opt.yAxis[index].splitNumber=1;
            }
        }
        charts["competitor-histograms"]={height,option:opt};
        function bars(name,subtitle,columns,order,metricMax) {
            const opt=base(name,subtitle),height=120+order.length*26;
            const left=190,available=widths-left-26,cell=available/columns.length;
            for (const [i,c] of columns.entries()) {
                const x=left+i*cell;
                opt.title.push({text:c.title,left:x,top:66,textStyle:{fontSize:13,color:theme.foreground}});
                opt.grid.push({left:x,width:cell-42,top:100,bottom:28});
                opt.xAxis.push({...axis,gridIndex:i,type:"value",min:0,max:metricMax??null,splitNumber:3,axisLabel:{...axis.axisLabel,formatter:v=>String(Number(v.toFixed(1)))}});
                opt.yAxis.push({...axis,gridIndex:i,type:"category",inverse:true,data:order.map(r=>r.name+(r.status==="failed"?" (partial)":"")),
                    axisLabel:{show:i===0,color:theme.foreground,fontSize:12,interval:0},axisLine:{show:false}});
                opt.series.push({type:"bar",xAxisIndex:i,yAxisIndex:i,barMaxWidth:12,
                    data:order.map(r=>({value:c.value(r),itemStyle:{color:colors[r.id]}})),
                    label:{show:true,position:"right",color:theme.foreground,fontSize:11,formatter:p=>p.value==null?"":Number(p.value).toFixed(1)}});
            }
            return {height,option:opt};
        }
        const latencyColumns = [
            {title:"Median",value:r=>r.stats.median},{title:"P95",value:r=>r.stats.p95},{title:"P99",value:r=>r.stats.p99},
        ].filter(column=>competitors.some(row=>column.value(row)!==null));
        const max=Math.ceil(Math.max(1,...latencyColumns.flatMap(column=>competitors.map(column.value)))/20)*20;
        charts["competitor-latency"]=bars("Reliable round-trip latency",model.modern?"Descriptive RTT percentiles (ms)":"Ordered by p99 (ms)",
            latencyColumns,competitors,max);
        const rates=model.competitors.filter(r=>r.rates.some(w=>w.median!==null));
        if (rates.length) charts["competitor-rate"]=bars("Reliable burst echo rate","Median completed echoes per second",[
            {title:"16 messages",value:r=>r.rates[0].median},{title:model.modern?"64 messages":"64 messages (paced)",value:r=>r.rates[1].median}],rates);
    }
    return charts;
}

function reportTables(model,compact=false) {
    const escape=value=>String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    const format=value=>value===null||value===undefined?"N/A":Array.isArray(value)?value.length?value.map(x=>x.toFixed(3)).join(", "):"N/A":typeof value==="number"?value.toFixed(3):String(value);
    const stat=(s,key)=>key==="n"||key==="modeCount"?(s?.[key]??"N/A"):format(s?.[key]);
    const fields=[["Samples","n"],["Mean","mean"],["Min","min"],["P10","p10"],["P25","p25"],["Median","median"],["P75","p75"],["P90","p90"],["P95","p95"],["P99","p99"],["Max","max"],["StdDev","sd"],["IQR","iqr"],["Mean AD","meanad"],["Median AD","mad"],["Mode","mode"],["Mode count","modeCount"],["Total","total"]];
    const table=(headers,rows)=>'<div align="center"><table align="center"><thead><tr>'+headers.map(h=>"<th>"+escape(h)+"</th>").join("")+"</tr></thead><tbody>\n"+rows.map(row=>'<tr align="right">'+row.map((cell,i)=>"<td"+(i===0?' align="left"':"")+">"+escape(cell)+"</td>").join("")+"</tr>").join("\n")+"\n</tbody></table></div>";
    const details=(title,body)=>"<details>\n<summary>"+title+"</summary>\n\n"+body+"\n\n</details>";
    const state=row=>row.status==="failed"?(model.modern?"RTT failure at trial ":"Partial (stopped at trial ")+row.failedAt+(model.modern?"":")"):"Measured";
    const selfFields=fields.filter(([_,k])=>!compact||["n","mean","median","p95","p99","max","sd","mad"].includes(k));
    const delta=(a,b)=>typeof a==="number"&&typeof b==="number"?(b-a>=0?"+":"")+(b-a).toFixed(3):"N/A";
    const compare=(s,c,fields)=>table(["Statistic","Source","Candidate","Change"],fields.map(([label,k])=>[label,stat(s,k),stat(c,k),delta(s?.[k],c?.[k])]));
    const self=details("RTT statistics (ms)",compare(model.source?.stats,model.candidate?.stats,selfFields));
    const headline=table(["Metric","Source","Candidate","Change"],[
        ...[["Median RTT (ms)","median"],["P95 RTT (ms)","p95"],["P99 RTT (ms)","p99"],["Standard deviation (ms)","sd"],["IQR (ms)","iqr"]].map(([label,k])=>[label,stat(model.source?.stats,k),stat(model.candidate?.stats,k),delta(model.source?.stats?.[k],model.candidate?.stats?.[k])]),
        ...[0,1].filter(j=>model.self.some(r=>r.rates[j].median!==null)).map(j=>[j?(model.modern?"64-message rate (echoes/s)":"64-message paced rate (echoes/s)"):"16-message rate (echoes/s)",format(model.source?.rates[j].median),format(model.candidate?.rates[j].median),delta(model.source?.rates[j].median,model.candidate?.rates[j].median)]),
    ]);
    const echoFields=fields.filter(([_,k])=>k!=="total");
    const rateCols=compact?echoFields.filter(([_,k])=>["n","mean","median","sd","min","max"].includes(k)):echoFields;
    const echoRate=(rows,j)=>table(["Library",...rateCols.map(x=>x[0])],rows.map(r=>[r.name,...rateCols.map(([_,k])=>!r.rates[j].stats&&k==="median"?format(r.rates[j].median):stat(r.rates[j].stats,k))]));
    const selfRates=[0,1].filter(j=>model.self.some(r=>r.rates[j].median!==null)).map(j=>details(`${j?64:16}-message echo rate statistics (echoes/s)`,compare(model.source?.rates[j].stats,model.candidate?.rates[j].stats,rateCols))).join("\n\n");
    const groups=compact?[fields.filter(([_,k])=>["n","mean","median","p95","p99","max","sd","mad"].includes(k))]:[fields.slice(0,11),fields.slice(11)];
    const competitorStats=groups.map((g,i)=>details(i?"Dispersion and sample statistics (ms)":"RTT location and percentiles (ms)",table(["Library",...g.map(x=>x[0])],model.competitors.map(r=>[r.name,...g.map(([_,k])=>stat(r.stats,k))])))).join("\n\n");
    const competitorRates=[0,1].filter(j=>model.competitors.some(r=>r.rates[j].median!==null)).map(j=>details(`${j?64:16}-message echo rate statistics (echoes/s)`,echoRate(model.competitors,j))).join("\n\n");
    const delivery=(rows)=>details("Delivery results",table(["Library","Reliable 16","Reliable 64","Unreliable echoes","Result"],rows.map(r=>[r.name,...r.rates.map(w=>{
        if (w.delivery) return `${w.delivery.echoed}/${w.delivery.sent} echoes, ${w.delivery.duplicates} dup., ${w.delivery.reordered} reordered`;
        return w.attempted?w.completed+"/"+w.attempted:"N/A";
    }),r.unreliable.sent?r.unreliable.echoed+"/"+r.unreliable.sent:"N/A",state(r)])));
    const sweeps=rows=>model.modern&&!compact&&rows.some(row=>row.load)?details("Sustained load sweep",table(
        ["Library","Lane","Target/s","Observed blocks","Actual sends/s (median)","In-window echoes/s (median; range)","Echoed / submitted","Duplicates","Reordered","Submission (median µs/call)","Max client frame (ms)"],
        rows.flatMap(row=>["reliable","unreliable","mixed","recovery"].flatMap(lane=>(row.load?.[lane]??[]).map(load=>[
            row.name,lane,load.rate,load.observed+"/"+load.blocks.length,format(median(load.offered)),
            load.active.length?`${format(median(load.active))} (${format(Math.min(...load.active))} to ${format(Math.max(...load.active))})`:"N/A",
            load.observed?`${load.echoed}/${load.sent}`:"N/A",load.duplicates,load.reordered,
            format(median(load.blocks.filter(block=>block.status==="observed"&&block.sent>0)
                .map(block=>block.submissionSeconds*1e6/block.sent))),
            load.observed?format(1000*Math.max(...load.blocks.filter(block=>block.status==="observed").map(block=>block.maxFrameSeconds))):"N/A",
        ]))))):"";
    const telemetry=rows=>model.fixtureVersion>=7&&!compact?details("Loaded latency and client runtime",table(
        ["Library","Lane","Target/s","Probe echoes / sent","Median probe (ms)","Max probe (ms)",
            "Median frame (mean ms per block)","Median sampled heap growth (KiB)","Median heap after drain minus start (KiB)"],
        rows.flatMap(row=>["reliable","unreliable","mixed","recovery"].flatMap(lane=>(row.load?.[lane]??[]).map(load=>{
            const blocks = load.blocks.filter(block=>block.status==="observed");
            const probes = blocks.flatMap(block=>block.probeSamples);
            return [row.name,lane,load.rate,blocks.length?`${probes.length}/${blocks.reduce((n, block)=>n+block.probeSent,0)}`:"N/A",
                format(median(probes.map(sample=>sample/1000))),format(probes.length?Math.max(...probes)/1000:null),
                format(median(blocks.filter(block=>block.frames>0).map(block=>block.frameTotalSeconds*1000/block.frames))),
                format(median(blocks.map(block=>block.heapPeakKiB-block.heapStartKiB))),
                format(median(blocks.map(block=>block.heapAfterDrainKiB-block.heapStartKiB)))];
        })))
    )+"<p>RTT probes sample the measured traffic. Heap readings include the whole client Luau runtime and fixture bookkeeping.</p>"):"";
    const traffic=rows=>model.fixtureVersion>=7&&!compact?details("Studio client traffic (KB/s)",table(
        ["Library","Lane","Target/s","Median delivered/s","Pre-window send","Active send","Pre-window receive","Active receive"],
        rows.flatMap(row=>["reliable","unreliable","mixed","recovery"].flatMap(lane=>(row.load?.[lane]??[]).map(load=>{
            const samples = load.blocks.filter(block=>block.status==="observed"&&block.traffic.samples>0).map(block=>block.traffic);
            return [row.name,lane,load.rate,format(median(load.active)),
                format(median(samples.map(value=>value.beforeSendKBps))),
                format(median(samples.map(value=>value.sendKBpsTotal/value.samples))),
                format(median(samples.map(value=>value.beforeReceiveKBps))),
                format(median(samples.map(value=>value.receiveKBpsTotal/value.samples)))];
        })))
    )+"<p>Engine rate estimates include other Studio traffic and may lag the window. Compare delivered rates before comparing these readings.</p>"):"";
    const capacity=model.profile==="source"&&model.fixtureVersion>=7&&!compact?details("Qualified reliable echo rates",table(
        ["Library","Last passing tested rate/s","Next tested point","Observations","Adaptive probes by block"],
        model.rows.map(row=>{
            const value = row.load?.capacity;
            const point = value?.next;
            return [row.name,format(value?.lastPassingRate),point?`${point.rate}/s (${point.status})`:value?"Sweep ceiling":"N/A",
                value?.points.map(p=>`${p.rate}: ${p.status}`).join(", ")??"N/A",
                row.load?.refinements?.map(point=>`#${point.trial} ${point.rate}/s ${point.status}`).join(", ")||"N/A"];
        })
    )+"<p>All scheduled blocks must offer at least 95% of planned traffic, echo at least 99% in-window and all by drain, report zero duplicates, stay within 50 ms maximum client frame time, and return every sampled RTT in at most 100 ms. The separate recovery lane repeats the lowest rate after the highest offered rate. The highest passing point is a tested rate. A pass at the sweep ceiling establishes a lower bound.</p>"):"";
    const downstream=model.profile==="source"&&model.fixtureVersion>=7&&!compact
        ?details("One-way server-to-client mixed payload delivery",table(
            ["Library","Block","Status","Sent / planned","Received","Server sends/s","Server send-call ms",
                "Peak server frame ms","Peak client frame ms","Client drain ms"],
            model.rows.flatMap(row=>row.load?.downstream?.length ? row.load.downstream.map(block=>[
                row.name,block.trial,block.status,block.sent===undefined?"N/A":`${block.sent}/${block.planned}`,
                format(block.received),format(block.seconds>0?block.sent/block.seconds:null),
                format(block.callSeconds===undefined?null:block.callSeconds*1000),
                format(block.maxServerFrameSeconds===undefined?null:block.maxServerFrameSeconds*1000),
                format(block.maxClientFrameSeconds===undefined?null:block.maxClientFrameSeconds*1000),
                format(block.drainSeconds===undefined?null:block.drainSeconds*1000)
            ]) : [[row.name,"N/A","Unavailable","N/A","N/A","N/A","N/A","N/A","N/A","N/A"]])
        )+"<p>The client records receipt through drain. The sender uses its own clock. No application echoes are sent.</p>"):"";
    const note="Median uses the middle observations. Other percentiles use nearest rank. Standard deviation uses n-1. Mean AD and median AD are absolute deviations from their respective centers. Mode uses exact recorded values; N/A indicates no repeated value."+
        (model.fixtureVersion>=7?" RTT P95 needs at least 20 samples and P99 needs at least 100.":"");
    const probe=model.initializationProbe;
    const startup=probe&&!compact?details("Native RTT before and after endpoint setup",table(
        ["Before setup (ms)","After setup (ms)"],[[format(probe.beforeMs),format(probe.afterMs)]]
    )+"<p>Ordered diagnostic within one session. Drift and background activity can both contribute.</p>"):"";
    const mixedRows=model.rows.flatMap(row=>(row.load?.mixedBursts??[]).map(block=>[
        row.name,block.messages===4?"Large (4 KiB buffer)":"Small (32 B buffer)",block.trial,
        block.echoed+"/"+block.sent,block.status,format(block.seconds),
    ]));
    const mixed=mixedRows.length&&!compact?details("Mixed reliable payload bursts",table(
        ["Library","Payload","Block","Echoed / submitted","Status","Seconds"],mixedRows)):"";
    const schemaComparison = !compact && model.rows.some(row=>row.id==="NetworkerCandidateSchema")
        ? details("Mixed-record submission by schema mode",table(
            ["Library","Trial","Target/s","Echoed / submitted","Client submission (µs/message)"],
            model.rows.filter(row=>["NetworkerBase","NetworkerCandidate","NetworkerBaseSchema","NetworkerCandidateSchema","BitNet","RobloxRemoteEvent"].includes(row.id))
                .flatMap(row=>(row.load?.mixed??[]).flatMap(load=>load.blocks.map(block=>[
                    row.name,block.trial,load.rate,block.status==="observed"?block.echoed+"/"+block.sent:block.status,
                    format(block.status==="observed"&&block.sent>0?block.submissionSeconds*1e6/block.sent:null),
                ])))
        )+"<p>Client submission includes payload construction and adapter calls. Deferred processing occurs outside this timer.</p>") : "";
    const setup=model.modern&&!compact&&model.rows.some(row=>row.load)?details("Client adapter setup",table(
        ["Library","Wall time (ms)"],model.rows.map(row=>[row.name,format(row.load?.setupSeconds==null?null:row.load.setupSeconds*1000)]))):"";
    return {headline,self:[self,selfRates,delivery(model.self),sweeps(model.self),telemetry(model.self),traffic(model.self),startup,schemaComparison,mixed,downstream].filter(Boolean).join("\n\n"),competitors:[competitorStats,competitorRates,delivery(model.competitors),sweeps(model.competitors),telemetry(model.competitors),traffic(model.competitors),capacity,setup,note].filter(Boolean).join("\n\n")};
}

function summarize(model) {
    const source=model.source?.stats,candidate=model.candidate?.stats;
    if (model.modern) {
        const changes=model.paired.map(pair=>pair.differenceMs);
        const spread=changes.length?` Median paired RTT change ${model.medianDifferenceMs.toFixed(3)} ms (range ${Math.min(...changes).toFixed(3)} to ${Math.max(...changes).toFixed(3)} ms).`:"";
        return `${model.profile==="source"?"Source-profile":"Preliminary PR"} methodology ${model.fixtureVersion ?? 5}, ${changes.length} paired RTT blocks in one Studio session.`+
            spread+" Differences are descriptive. See the downloadable report for sustained load, delivery and submission timing.";
    }
    if (!source||!candidate) return "Source or candidate RTT evidence is incomplete.";
    const fmt=x=>x===null?"N/A":x.toFixed(3);
    const wins=model.paired.filter(p=>p.differenceMs<0).length;
    return `Candidate median RTT was lower in ${wins}/${model.paired.length} paired trials (median paired change: ${fmt(model.medianDifferenceMs)} ms). Standard deviation changed from ${fmt(source.sd)} ms to ${fmt(candidate.sd)} ms; maximum RTT changed from ${fmt(source.max)} ms to ${fmt(candidate.max)} ms.`;
}

function composeSvg(images,width) {
    let y=0;
    const parts=images.map(({svg,height})=>{
        if (!svg.startsWith("<svg ")) throw Error("Unexpected ECharts SVG");
        const content=svg.replace(/^<svg /,`<svg x="0" y="${y}" `);
        y+=height+12;return content;
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.max(1,y-12)}" viewBox="0 0 ${width} ${Math.max(1,y-12)}">${parts.join("\n")}</svg>\n`;
}

function writeReport(directory,receipt,session,theme,echarts,fs,path) {
    const model=makeModel(receipt,session),ids=pins.map(spec=>spec.kind==="engine"?"RobloxRemoteEvent":spec.name);
    for (const spec of roster.additional) ids.push(spec.name);
    for (const row of model.rows) if (!ids.includes(row.id)) ids.push(row.id);
    const colors=palette(theme,ids,roster.seriesColors);
    const specs=chartOptions(model,theme,colors),images={};
    for (const [name,{height,option}] of Object.entries(specs)) {
        const chart=echarts.init(null,null,{renderer:"svg",ssr:true,width:theme.width,height});
        try {
            chart.setOption(option);
            const svg=chart.renderToSVGString();
            images[name]={svg,height};
            fs.writeFileSync(path.join(directory,name+".svg"),svg);
        } finally {chart.dispose();}
    }
    const self=["source-histogram","source-paired","source-distribution"].filter(n=>images[n]).map(n=>images[n]);
    const competitors=["competitor-histograms","competitor-latency","competitor-rate"].filter(n=>images[n]).map(n=>images[n]);
    if (self.length) fs.writeFileSync(path.join(directory,"comparison-extra.svg"),composeSvg(self,theme.width));
    if (competitors.length) fs.writeFileSync(path.join(directory,"delivery.svg"),composeSvg(competitors,theme.width));
    fs.writeFileSync(path.join(directory,"descriptive-statistics.json"),JSON.stringify({model,colors},null,2)+"\n");
    const tables=reportTables(model),img=name=>images[name]?`<div data-chart="${name}"><img width="100%" src="${name}.svg" alt="${name}"></div>`:"";
    const data=JSON.stringify(specs).replaceAll("<","\\u003c");
    const interactive='<script src="echarts.min.js"></script><script>const specs='+data+';if(window.echarts){for(const node of document.querySelectorAll("[data-chart]")){const spec=specs[node.dataset.chart];if(!spec)continue;const original=node.firstElementChild;const target=document.createElement("div");target.style.width="100%";target.style.height=spec.height+"px";node.append(target);try{const chart=echarts.init(target,null,{renderer:"svg"});const option=spec.option;option.tooltip={trigger:"axis"};for(const series of option.series){series.silent=false;if(series.label){series.label.formatter=p=>typeof p.value==="number"?Number(p.value.toFixed(3)).toString():"";}}chart.setOption(option);original.style.display="none";window.addEventListener("resize",()=>chart.resize());}catch(error){target.remove();}}}</script>';
    fs.writeFileSync(path.join(directory,"report.html"),"<!doctype html><html><head><meta charset=\"utf-8\"><title>Studio benchmark report</title><style>body{font-family:system-ui;background:#0d1117;color:#e6edf3;max-width:1100px;margin:auto;padding:24px}table{border-collapse:collapse}td,th{border:1px solid #30363d;padding:5px}details{margin:16px 0;overflow:auto}img{display:block;margin:16px 0}</style></head><body><h1>Studio benchmark report</h1><h2>Networker Benchmarks</h2><p>"+summarize(model)+"</p>"+tables.headline+["source-histogram","source-paired","source-distribution"].map(img).join("")+tables.self+"<h2>Competitor Benchmarks</h2>"+["competitor-histograms","competitor-latency","competitor-rate"].map(img).join("")+tables.competitors+interactive+"</body></html>");
    return {model,images,hasChart:self.length>0,hasDelivery:competitors.length>0};
}

module.exports={median,describe,palette,makeModel,histogram,bounds,chartOptions,reportTables,summarize,composeSvg,writeReport};
