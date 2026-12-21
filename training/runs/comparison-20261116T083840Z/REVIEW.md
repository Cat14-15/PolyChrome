# Fifth pilot: controlled learning-rate comparison

Same checkpoint, six training examples, three related validation examples, seed, rank 4, three epochs and evaluation as fourth pilot. Only the learning rate was changed from 0.0002 to 0.00002. The fourth run is `../round4-20261116T081734Z/run.json` and fifth is `../round5-20261116T083350Z/run.json`.

Average per-example training loss: 4th 0.5807 -> 0.2937; 5th 0.5807 -> 0.5598. Average per-example validation loss: 4th 0.9367 -> 0.5890; 5th 0.9367 -> 0.9157. This small, related validation set is not a general benchmark.

On seven previously used Unity tasks, manual static review: base 5/7, fourth 3/7, fifth 5/7. Fifth answers for coroutine and inventory include the required namespaces, unlike the fourth. The fifth still fails trigger_once (wrong callback and destroys instead of disabling) and angle (incorrect direction calculation). All seven fifth-pilot responses independently compile with standalone Roslyn against Unity 6000.5 and .NET 9 references; Unity Editor compilation and runtime were not performed. Three HTML probes remain correct.

For this tiny specific dataset and these repeatedly used prompts, the lower learning rate largely preserved original behavior while producing much smaller loss changes. This does not prove a general causal rule, establish an optimal learning rate, or demonstrate improved Unity ability. Future model selection needs a substantial, correctly licensed set of realistic Unity repairs and untouched final evaluation tasks, actual Unity compilation and execution, and an agent workflow for testing end-to-end project tasks.
