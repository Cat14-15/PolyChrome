"""Narrow, fail-closed C# repair for one observed null-assignment pattern.

This is an exploratory post-result rule, not a general C# semantic analyzer.
"""
import re
class Unsupported(ValueError):pass
PATTERN=re.compile(r'(?m)^(?P<indent>[ \t]*)(?P<var>name)\s*=\s*\((?P=var)\s*\?\?\s*""\)\.Trim\(\)\.Substring\(0,\s*Math\.Min\((?P<limit>\d+),\s*(?P=var)\.Length\)\);')

def propose(source,request,feedback):
 if 'NullReferenceException' not in feedback or not re.search(r'\bnull\b',request,re.I):raise Unsupported('no matching actual null failure')
 if not re.search(r'\bpublic\s+string\s+name\s*=\s*""\s*;',source):raise Unsupported('expected simple string field absent')
 if not re.search(r'^using\s+System\s*;',source,re.M):raise Unsupported('System namespace missing')
 matches=list(PATTERN.finditer(source))
 if len(matches)!=1:raise Unsupported('pattern absent or ambiguous')
 m=matches[0];limit=m.group('limit')
 if not re.search(r'\b'+re.escape(limit)+r'\b',request):raise Unsupported('limit not established by visible request')
 old=m.group(0);indent=m.group('indent');name=m.group('var')
 new=indent+name+' = ('+name+' ?? "").Trim();\n'+indent+name+' = '+name+'.Substring(0, Math.Min('+limit+', '+name+'.Length));'
 return {'old':old,'new':new,'reason':'NullReferenceException plus same-variable dereference before assignment; normalize before reading its length.'}
