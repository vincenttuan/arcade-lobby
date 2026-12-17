import {mkdir,copyFile,cp} from 'node:fs/promises';
const root=new URL('../',import.meta.url),dist=new URL('dist/',root);
await mkdir(dist,{recursive:true});
for(const name of ['index.html','style.css','app.js'])await copyFile(new URL(name,root),new URL(name,dist));
for(const name of ['shared','assets'])await cp(new URL(name,root),new URL(name,dist),{recursive:true});
