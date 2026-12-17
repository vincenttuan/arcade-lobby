import {setTimeout as delay} from 'node:timers/promises';

const {GITHUB_REPOSITORY:repository,GITHUB_RUN_ID:runId,GITHUB_TOKEN:token}=process.env;
if(!repository||!runId||!token)throw new Error('This helper runs inside GitHub Actions.');
for(let attempt=0;attempt<24;attempt++){
  const response=await fetch(`https://api.github.com/repos/${repository}/actions/runs/${runId}/artifacts`,{
    headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
    signal:AbortSignal.timeout(10000)
  });
  if(!response.ok)throw new Error(`Artifact metadata request failed (${response.status}); check actions: read permission.`);
  const body=await response.json();
  if(body.artifacts?.some(artifact=>artifact.name==='github-pages'&&!artifact.expired)){
    console.log('Pages artifact is available to the deployment API.');process.exit(0);
  }
  await delay(2000);
}
throw new Error('Pages artifact metadata was not available within 48 seconds.');
