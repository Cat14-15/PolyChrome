"""Conservative decision from a single completed API response, not live KV accounting."""
class UsageError(ValueError):pass

def assess(usage, *, context_limit, next_response_reserve, safety_margin):
 if not isinstance(usage,dict):raise UsageError('runtime usage is missing')
 values=[]
 for k in ('prompt_tokens','completion_tokens','total_tokens'):
  v=usage.get(k)
  if type(v) is not int or v<0:raise UsageError('invalid runtime '+k)
  values.append(v)
 prompt,completion,total=values
 if total!=prompt+completion:raise UsageError('usage totals disagree')
 if any(type(x) is not int or x<0 for x in (context_limit,next_response_reserve,safety_margin)) or context_limit==0:raise UsageError('invalid budget')
 detail=usage.get('prompt_tokens_details') or {}
 if not isinstance(detail,dict):raise UsageError('invalid cache details')
 cached=detail.get('cached_tokens',0)
 if type(cached) is not int or cached<0 or cached>prompt:raise UsageError('invalid cached token count')
 # cached tokens are already part of prompt_tokens: never count them twice.
 return {'last_prompt_tokens':prompt,'last_completion_tokens':completion,'last_total_tokens':total,
         'cached_tokens_in_prompt':cached,'context_limit':context_limit,'next_response_reserve':next_response_reserve,
         'safety_margin':safety_margin,'rollover_recommended':total+next_response_reserve+safety_margin>=context_limit,
         'limitation':'last response only; next messages, tool definitions and template changes require a fresh count'}
