# C# 핵심 정리 (직접 작성)

## 기본
값 형식(int, float, bool, struct, enum)은 복사되고, 참조 형식(class, string, 배열, List)은 같은 객체를 가리킨다. string 은 참조 형식이지만 바뀌지 않는다(합치면 새 문자열). var 는 컴파일러가 형식을 정한다. null 허용: int?, string?, 확인은 ?. ?? ??= 연산자. 상수 const, 읽기 전용 readonly.

## 클래스
public class Player { public string Name { get; private set; } public int Hp = 100; public Player(string n) { Name = n; } public virtual void Hit(int d) { Hp -= d; } }
상속 class Boss : Player 에서 override 로 재정의, base.Hit(d) 로 부모 호출. interface 는 멤버 약속만, abstract class 는 일부 구현 포함. static 은 인스턴스 없이 사용. 접근: public, private(기본), protected, internal.

## 컬렉션과 LINQ
List<T>(Add, Remove, Contains, Count, Sort), Dictionary<K,V>(TryGetValue 로 안전하게 조회, 없는 키를 인덱서로 읽으면 예외), HashSet<T>, Queue<T>, Stack<T>. using System.Linq; 로 items.Where(x => x.Hp > 0).Select(x => x.Name).ToList(), Any, First/FirstOrDefault, OrderBy, Sum, GroupBy. LINQ 는 새 메모리를 쓰므로 Unity 의 Update 에서는 피한다.

## 예외와 using
try { ... } catch (FileNotFoundException e) { ... } finally { ... }. throw; 는 스택을 보존해 다시 던진다. IDisposable 은 using var f = File.OpenRead(path); 로 자동 정리.

## 비동기
async Task<int> LoadAsync() { await Task.Delay(1000); return 1; }. await 는 완료를 기다리되 스레드를 막지 않는다. async void 는 이벤트 핸들러에만. Task.WhenAll 로 여러 개 동시 대기. 취소는 CancellationToken.

## 문법 모음
- 문자열 보간: $"{name} 체력 {hp:F1}"
- 패턴 매칭: if (obj is Enemy e && e.Hp > 0), switch 식: x switch { 1 => "하나", _ => "기타" }
- 람다와 델리게이트: Action<int>, Func<int,bool>, event Action OnDie; 호출은 OnDie?.Invoke();
- record, 튜플 (int a, int b) = (1, 2), 인덱서, 확장 메서드 static int Twice(this int x)
- 제네릭 T Max<T>(T a, T b) where T : IComparable<T>

## 흔한 오류
- CS0103 이름이 없음: 오타 또는 using 빠짐. CS0161 모든 경로가 값을 반환하지 않음. CS8600 계열: nullable 경고.
- InvalidOperationException "컬렉션이 수정됨": foreach 도중 Add/Remove. 복사본(ToList())을 돌리거나 역순 for.
- 정수 나눗셈은 소수점이 버려진다(1/2 == 0, 1f/2 == 0.5f). 배열/리스트 범위를 넘으면 IndexOutOfRange 또는 ArgumentOutOfRange.
- 문자열 비교는 ==(값 비교), 대소문자 무시는 string.Equals(a, b, StringComparison.OrdinalIgnoreCase).
