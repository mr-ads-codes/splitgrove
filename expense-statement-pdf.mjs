const width = 595, height = 842, scale = 2;
const left = 36, right = 559, bottom = 780, start = 160, leading = 13;
const ink = '#17332b', muted = '#4d6459', accent = '#e8f0dc', rule = '#d7e1d9';
const tableHead = ['Date','Expense / category','Paid by','Shared with','Amount (PKR)'];
const columnX = [left+7,112,250,347,right-7], columnWidth = [62,129,89,124,76];
const number = new Intl.NumberFormat('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
const format = cents => number.format(cents/100);
const encoder = new TextEncoder();

function text(ctx, value, x, y, {size=10, bold=false, color=ink, align='left'}={}) {
  ctx.font = (bold?'bold ':'')+size+'px sans-serif';
  ctx.fillStyle = color; ctx.textAlign = align;
  ctx.fillText(value,x,y);
}

function wrap(ctx, value, widthLimit, size=10) {
  ctx.font = size+'px sans-serif';
  const lines = [];
  let line = '';
  const put = piece => {
    if (line && ctx.measureText(line+' '+piece).width>widthLimit) {
      lines.push(line);line='';
    }
    line += (line?' ':'')+piece;
  };
  for (const word of String(value).trim().split(/\s+/u)) {
    if (ctx.measureText(word).width<=widthLimit) {put(word);continue;}
    const graphemes=typeof Intl.Segmenter==='function' ? Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(word),x=>x.segment) : Array.from(word);
    let chunk='';
    for (const character of graphemes) {
      if (chunk && ctx.measureText(chunk+character).width>widthLimit) {put(chunk);lines.push(line);line='';chunk='';}
      chunk+=character;
    }
    if (chunk) put(chunk);
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

function makeBrowserCanvas(w,h) {
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;return canvas;
}
function jpeg(canvas) {
  return new Promise((resolve,reject)=>{
    canvas.toBlob(blob=>blob ? resolve(blob) : reject(new Error('Could not render the PDF statement.')),'image/jpeg',.88);
  });
}

// Each rendered page is self-contained. Image pages preserve any script the
// user's browser can render (including Urdu) without downloading a font.
function pdfFromJpegs(images) {
  const chunks = [], offsets = [0];
  let offset=0;
  const append = part => {
    const item=typeof part==='string'?encoder.encode(part):part;
    chunks.push(item);offset+=item instanceof Blob?item.size:item.byteLength;
  };
  const object = (id,...parts) => {
    offsets[id]=offset;append(id+' 0 obj\n');parts.forEach(append);append('\nendobj\n');
  };
  append('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_,i)=>(3+i*3)+' 0 R').join(' ')}] >>`);
  for (const [i,img] of images.entries()) {
    const page=3+i*3, graphic=page+1, stream=page+2;
    const draw=`q ${width} 0 0 ${height} 0 0 cm /Im Do Q\n`;
    object(page,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im ${graphic} 0 R >> >> /Contents ${stream} 0 R >>`);
    object(graphic,`<< /Type /XObject /Subtype /Image /Width ${width*scale} /Height ${height*scale} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.size} >>\nstream\n`,img,'\nendstream');
    object(stream,`<< /Length ${draw.length} >>\nstream\n${draw}endstream`);
  }
  const xref=offset;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const item of offsets.slice(1)) append(String(item).padStart(10,'0')+' 00000 n \n');
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks,{type:'application/pdf'});
}

export async function expenseStatementPdf({rows, groupName, dates, memberLabel}, createCanvas=makeBrowserCanvas) {
  const period=dates.length===1?dates[0]:dates[0]+' to '+dates.at(-1);
  const total=format(rows.reduce((sum,row)=>sum+row.amount,0));
  const images=[];
  let canvas, ctx, y;
  function page() {
    canvas=createCanvas(width*scale,height*scale);ctx=canvas.getContext('2d');ctx.scale(scale,scale);
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);
    ctx.fillStyle=ink;ctx.fillRect(0,0,width,9);
    text(ctx,'SPLITGROVE',left,38,{size:11,bold:true,color:muted});
    text(ctx,'Expense statement',left,66,{size:25,bold:true});
    const name=wrap(ctx,groupName,306,12);
    for(const [i,line] of name.slice(0,3).entries()) text(ctx,line,left,86+i*13,{size:12,bold:true});
    text(ctx,period,right,85,{size:11,align:'right',color:muted});
    text(ctx,rows.length+(rows.length===1?' expense':' expenses')+'  |  PKR '+total,right,104,{size:11,bold:true,align:'right'});
    ctx.fillStyle=accent;ctx.fillRect(left,132,right-left,24);
    tableHead.forEach((label,i)=>text(ctx,label,columnX[i],147,{size:9,bold:true,align:i===4?'right':'left'}));
    ctx.fillStyle=rule;ctx.fillRect(left,799,right-left,1);
    text(ctx,'Splitgrove  /  Group expense statement',left,818,{size:9,color:muted});
    text(ctx,'Page '+(images.length+1),right,818,{size:9,align:'right',color:muted});
    y=start;
  }
  async function finishPage() {
    images.push(await jpeg(canvas));
  }
  page();
  for (const [index,e] of rows.entries()) {
    const columns=[
      [e.date],
      [...wrap(ctx,e.title,columnWidth[1]), e.category],
      wrap(ctx,memberLabel(e.payer),columnWidth[2]),
      wrap(ctx,e.participants.map(memberLabel).join(', '),columnWidth[3]),
      [format(e.amount)]
    ];
    const lineCount=Math.max(...columns.map(c=>c.length));
    if (y!==start && y+Math.min(lineCount*leading+10,bottom-start)>bottom) {await finishPage();page();}
    for (let line=0;line<lineCount;) {
      const take=Math.min(lineCount-line,Math.floor((bottom-y-10)/leading));
      const rowHeight=take*leading+10;
      if(index%2===0) {ctx.fillStyle='#f6f8f4';ctx.fillRect(left,y,right-left,rowHeight);}
      for (const [i,content] of columns.entries()) {
        if (line && i===0) text(ctx,'Continued',columnX[i],y+14,{size:9,color:muted});
        for (const [k,value] of content.slice(line,line+take).entries()) {
          text(ctx,value,columnX[i],y+14+k*leading,{
            color:i===1 && line+k===content.length-1?muted:ink,
            bold:i===4,align:i===4?'right':'left'
          });
        }
      }
      y+=rowHeight;line+=take;
      if (line<lineCount) {await finishPage();page();}
    }
  }
  await finishPage();
  return pdfFromJpegs(images);
}
