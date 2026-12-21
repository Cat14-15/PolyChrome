const path = require('node:path');
// keep35agent, context 20480 with MTP and CPU mmproj, RTX 5060 Laptop.
// Observed 7357 MiB used after text generation at 28. Leave 1 GiB for display/vision.
function budget(head, opts, mode, devices, log) {
  if (mode !== 'gpu' || head.device !== 'CUDA0' || opts.ncmoe !== 28 ||
      opts.ctx !== 20480 || !['1','cache'].includes(process.env.POLY_MOE_BUDGET) ||
      path.basename(head.file) !== 'Qwen4-35B-A3B-keep35agent-00001-of-00002.gguf') return opts;
  if (!/CUDA0:\s*NVIDIA GeForce RTX 5060 Laptop GPU\s*\(8\d{3} MiB,/.test(devices)) return opts;
  if (process.env.POLY_MOE_BUDGET === 'cache') {
    log('keep35agent 5060 Laptop: ncmoe 32, 512 MiB expert cache, idle sleep 300 s');
    return {...opts,ncmoe:32,expertArgs:['--moe-cache-mib','512','--moe-cache-cpu-share','0.5','--sleep-idle-seconds','300']};
  }
  log('keep35agent 5060 Laptop: ncmoe 30, CPU mmproj and MTP unchanged');
  return {...opts,ncmoe:30};
}
module.exports = {budget};
