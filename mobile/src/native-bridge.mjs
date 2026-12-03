import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const pdfFilePattern=/^sg-statement-(\d{13})-[0-9a-f-]+\.pdf$/;

export async function sharePdf(blob, filename) {
  if (!(blob instanceof Blob) || blob.type!=='application/pdf' || !blob.size || !/^[a-z0-9_-]+\.pdf$/.test(filename)) {
    throw new Error('Invalid expense statement.');
  }
  // Leave the newly shared file available for the receiving app to open.
  // Clear older exports from private cache without touching other files.
  const directory=Directory.Cache;
  const now=Date.now();
  try {
    const {files}=await Filesystem.readdir({directory,path:''});
    await Promise.allSettled(files.map(file=>{
      const match=pdfFilePattern.exec(file.name);
      if (match && now-Number(match[1])>60*60*1000) return Filesystem.deleteFile({directory,path:file.name});
    }));
  } catch {}
  const data=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error('The expense statement could not be opened.'));
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
  const suffix=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('');
  const path='sg-statement-'+now+'-'+suffix+'.pdf';
  const {uri}=await Filesystem.writeFile({directory,path,data});
  await Share.share({title:filename,files:[uri],dialogTitle:'Share expense statement'});
}

export async function shareInvite(url) {
  const link=new URL(url);
  if (link.origin!=='https://mr-ads-codes.github.io' || link.pathname!=='/splitgrove/' ||
      !/^#invite=[0-9a-f]{64}$/.test(link.hash) || link.search || link.username || link.password) {
    throw new Error('Invalid group invitation.');
  }
  await Share.share({title:'Splitgrove invitation',text:'Join my Splitgrove group:',url:link.href,dialogTitle:'Share group invitation'});
}
