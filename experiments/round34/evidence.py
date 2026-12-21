"""Evidence derived only from the visible request and the selected current method."""
import hashlib,re
CHO='ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'

def evidence(request, body):
 out=[]
 key=re.search(r'Shift\+([A-Za-z])',request,re.I)
 syllable=re.search(r'(?:compose|produces?)\s+([가-힣])',request,re.I)
 if key and syllable:
  initial=CHO[(ord(syllable.group(1))-0xAC00)//588];letter=key.group(1).lower()
  case=re.search(r"case\s+'"+re.escape(letter)+r"'\s*:\s*j\s*=\s*'([^']+)'",body)
  if case:out.append({'kind':'hangul_initial','origin':'user request and current method','request_syllable':syllable.group(1),'computed_initial':initial,'input_key':letter,'actual_mapping':case.group(1),'source_excerpt':case.group(0),'note':'Unicode syllable decomposition gives the initial consonant; verify context before editing.'})
 if re.search(r'\bnull\b',request,re.I) and re.search(r'\bname\b',request,re.I):
  expr=[x.strip() for x in body.splitlines() if re.search(r'\bname\b',x)][:4]
  if expr:out.append({'kind':'null_sensitive_name','origin':'user request and current method','source_lines':expr,'note':'On the right-hand side, a null-coalesced subexpression does not update the original variable before the assignment completes; inspect each dereference.'})
 return out

def task_state(request,selected_file,method,source,body,status,feedback):
 if not all(isinstance(x,str) and x for x in (request,selected_file,method,source,body,status)):raise ValueError('incomplete state')
 return {'request':request,'file':selected_file,'method':method,'source_sha256':hashlib.sha256(source.encode('utf8')).hexdigest(),'status':status,'actual_feedback':feedback,'observations':evidence(request,body)}
