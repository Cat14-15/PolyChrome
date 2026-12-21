# C++ 핵심 정리 (직접 작성, C++17/20 기준)

## 기본
컴파일 과정: 전처리(#include, #define) -> 컴파일(.cpp 마다 목적 파일) -> 링크. 선언은 헤더(.h), 정의는 .cpp. 헤더에는 #pragma once. 선언만 있고 정의가 없으면 링커 오류(undefined reference / LNK2019).
정수 크기는 플랫폼마다 달라 <cstdint> 의 int32_t, uint64_t 를 쓴다. auto 로 형식 추론, nullptr 로 널 포인터(NULL 대신).

## 참조와 포인터, const
T& 는 별칭(널 불가, 재지정 불가), T* 는 주소(널 가능). 큰 객체는 const T& 로 받아 복사를 피한다. const 는 "바꾸지 않겠다" 약속: const int* p(가리키는 값 불변), int* const p(포인터 불변). 멤버 함수 뒤 const 는 객체를 바꾸지 않는다는 뜻.

## 메모리와 RAII
new/delete 를 직접 쓰지 말고 스마트 포인터: std::unique_ptr<T>(유일 소유, std::make_unique), std::shared_ptr<T>(공유, 참조 횟수), std::weak_ptr<T>(순환 방지). 자원은 생성자에서 얻고 소멸자에서 반납(RAII). 파일, 락도 같은 방식(std::lock_guard).
이동: std::move 는 "이 값은 더 안 쓴다"는 표시, 이동 생성자는 자원을 훔쳐 온다. 소멸자·복사·이동 중 하나를 직접 쓰면 나머지도 생각한다(Rule of 5), 가능하면 아무것도 직접 쓰지 않는다(Rule of 0).

## 표준 라이브러리
std::vector(연속 배열, push_back, emplace_back, reserve), std::array, std::string, std::string_view(소유 없는 읽기 뷰, 임시 문자열에 쓰면 위험), std::map(정렬 트리), std::unordered_map(해시), std::set, std::pair/tuple, std::optional, std::variant. 알고리즘 <algorithm>: sort, find, find_if, transform, accumulate(<numeric>), v.erase(std::remove(v.begin(), v.end(), x), v.end()) 관용구(C++20 은 std::erase(v, x)).
범위 for: for (const auto& x : v). 람다: [&](int a){ return a + n; }, 캡처 [=] 복사 / [&] 참조.

## 클래스
생성자 초기화 목록 Foo(int a) : a_(a) {}, 단일 인자 생성자는 explicit. 가상 함수 virtual, 재정의 override, 다형성으로 쓸 기반 클래스의 소멸자는 virtual. 템플릿 template<typename T> T maxOf(T a, T b). C++20: concepts(requires), ranges, std::span, 구조적 바인딩 auto [k, v] = *map.begin().

## 흔한 오류
- 댕글링: 지역 변수의 참조/포인터를 반환, 벡터 재할당 뒤 옛 반복자/포인터 사용.
- 초기화 안 한 변수는 쓰레기 값. 부호 있는 정수 오버플로는 정의되지 않은 동작.
- 슬라이싱: 파생 객체를 기반 형식 값으로 복사하면 파생 부분이 잘린다(포인터/참조로 전달).
- 헤더에 using namespace std; 금지. 헤더에 함수 정의를 넣으려면 inline(안 그러면 ODR 위반).
- 컴파일 옵션: -Wall -Wextra, 디버그는 -g -fsanitize=address,undefined (MSVC 는 /W4 /fsanitize=address).
