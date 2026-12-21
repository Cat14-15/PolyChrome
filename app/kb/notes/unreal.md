# Unreal Engine C++ 핵심 정리 (직접 작성, UE 5 기준)

## 기본 클래스
UObject(가장 기본, 가비지 컬렉션 대상) > AActor(월드에 놓이는 것) > APawn(조종 가능) > ACharacter(이동 컴포넌트 포함). 컴포넌트는 UActorComponent > USceneComponent(위치 있음) > UStaticMeshComponent 등. 게임 규칙은 AGameModeBase, 상태 저장은 APlayerState/AGameStateBase, 입력과 의지는 APlayerController.

## 리플렉션 매크로
헤더 맨 아래 include 는 반드시 "파일이름.generated.h" 이고 마지막 include 여야 한다. 클래스 안 첫 줄에 GENERATED_BODY().
- UCLASS(Blueprintable), USTRUCT(BlueprintType), UENUM(BlueprintType)
- UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Stats") float Health = 100.f;
  지정자: EditAnywhere / EditDefaultsOnly / VisibleAnywhere, BlueprintReadOnly / BlueprintReadWrite, Replicated, meta=(ClampMin="0", AllowPrivateAccess="true").
  UObject 포인터 멤버는 UPROPERTY() 를 붙여야 가비지 컬렉터가 지켜 준다(안 붙이면 갑자기 dangling).
- UFUNCTION(BlueprintCallable, Category="Combat") void Attack(); BlueprintPure(실행핀 없는 읽기 함수), BlueprintImplementableEvent(블루프린트에서 구현), BlueprintNativeEvent(C++ 기본 + 블루프린트 재정의, 구현은 함수이름_Implementation), Server/Client/NetMulticast + Reliable(네트워크 RPC).

## Actor 수명
생성자(컴포넌트 CreateDefaultSubobject<T>(TEXT("이름")) 는 생성자에서만) -> PostInitializeComponents -> BeginPlay -> Tick(float DeltaTime) -> EndPlay. Tick 이 필요 없으면 PrimaryActorTick.bCanEverTick = false 로 꺼서 성능을 아낀다. 런타임 생성: GetWorld()->SpawnActor<AMyActor>(Class, Location, Rotation, Params). 제거: Destroy().

## 컨테이너와 문자열
TArray<T>(Add, Emplace, Remove, Contains, Num, 범위 for), TMap<K,V>(Find 는 포인터 반환), TSet<T>. FString(바꿀 수 있는 문자열), FName(이름 비교용 해시), FText(화면에 보이는 현지화 글). 변환: FString::Printf(TEXT("%d"), 3), FString::FromInt, FName(*Str), Name.ToString(). 문자열 리터럴은 TEXT("...") 로 감싼다.
스마트 포인터: TObjectPtr<T>(멤버용 UObject 포인터), TWeakObjectPtr<T>, TSharedPtr<T>(UObject 가 아닌 것), TUniquePtr.

## 로그와 디버그
UE_LOG(LogTemp, Warning, TEXT("체력 %f"), Health); 화면 출력: GEngine->AddOnScreenDebugMessage(-1, 3.f, FColor::Red, TEXT("메시지")); 선 그리기: DrawDebugLine, DrawDebugSphere. check(조건) 은 실패하면 중단, ensure(조건) 은 한 번 알리고 계속.

## 타이머와 델리게이트
GetWorldTimerManager().SetTimer(Handle, this, &AMyActor::OnTimer, 2.f, true); 취소 ClearTimer(Handle).
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FOnHit, int32, Damage); UPROPERTY(BlueprintAssignable) FOnHit OnHit; OnHit.Broadcast(10); 바인딩은 AddDynamic(this, &Class::Func) (함수에 UFUNCTION 필요).

## 입력 (Enhanced Input, UE 5.1 이후 기본)
UInputAction 과 UInputMappingContext 에셋을 만들고, 컨트롤러에서 AddMappingContext, 캐릭터에서 SetupPlayerInputComponent 안에 Cast<UEnhancedInputComponent>(PlayerInputComponent)->BindAction(Action, ETriggerEvent::Triggered, this, &AMyChar::Move). Build.cs 의 PublicDependencyModuleNames 에 "EnhancedInput" 가 있어야 한다.

## 빌드와 흔한 오류
- 헤더나 리플렉션 매크로를 바꾼 뒤에는 Live Coding 이 아니라 에디터를 닫고 전체 빌드한다.
- LNK2019/unresolved external: Build.cs 에 모듈 이름이 빠짐.
- 순환 include 는 헤더에서 forward declaration(class UFoo;) 하고 cpp 에서 include.
- 에디터에서 값이 안 바뀜: 블루프린트에서 덮어쓴 값이 C++ 기본값보다 우선한다.
- 컴포넌트가 null: 생성자에서 만들었는지, 블루프린트에서 지웠는지 확인. 생성자에서 GetWorld() 는 쓸 수 없다.
