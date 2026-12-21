from phase58 import *

if __name__=='__main__':
    a=np.array(read(57))
    val=a[a[:,3]>=50]
    t=read(58)['threshold']
    out=compare(val,t)
    print(out)
    save(59,out)
