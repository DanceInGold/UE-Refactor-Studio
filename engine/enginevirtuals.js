'use strict';
// Virtual functions of common Unreal base classes.
//
// C++ does not require the keyword "override": `virtual void BeginPlay();` – or even just
// `void BeginPlay();` – in an AActor subclass still overrides the engine function. Without the
// keyword the source alone cannot tell such a function apart from a new one, so this table names
// the virtual functions people override most often. A function listed here must keep its name:
// renamed, the engine would no longer call it and `Super::Name()` would no longer compile.

// class -> parent (engine inheritance, only as far as it matters for the lists below)
const PARENT = {
  AActor: 'UObject', AInfo: 'AActor', APawn: 'AActor', ADefaultPawn: 'APawn', ASpectatorPawn: 'ADefaultPawn', ACharacter: 'APawn',
  AController: 'AActor', APlayerController: 'AController', AAIController: 'AController',
  AGameModeBase: 'AInfo', AGameMode: 'AGameModeBase', AGameStateBase: 'AInfo', AGameState: 'AGameStateBase',
  APlayerState: 'AInfo', AHUD: 'AActor', APlayerCameraManager: 'AActor', AWorldSettings: 'AInfo',
  UActorComponent: 'UObject', USceneComponent: 'UActorComponent', UPrimitiveComponent: 'USceneComponent',
  UMeshComponent: 'UPrimitiveComponent', UStaticMeshComponent: 'UMeshComponent', USkeletalMeshComponent: 'UMeshComponent',
  UShapeComponent: 'UPrimitiveComponent', UBoxComponent: 'UShapeComponent', USphereComponent: 'UShapeComponent', UCapsuleComponent: 'UShapeComponent',
  UWidgetComponent: 'UMeshComponent', UCameraComponent: 'USceneComponent', USpringArmComponent: 'USceneComponent',
  UMovementComponent: 'UActorComponent', UNavMovementComponent: 'UMovementComponent', UPawnMovementComponent: 'UNavMovementComponent',
  UCharacterMovementComponent: 'UPawnMovementComponent', UFloatingPawnMovement: 'UPawnMovementComponent', UProjectileMovementComponent: 'UMovementComponent',
  UInputComponent: 'UActorComponent', UEnhancedInputComponent: 'UInputComponent',
  UVisual: 'UObject', UWidget: 'UVisual', UUserWidget: 'UWidget', UPanelWidget: 'UWidget',
  UAnimInstance: 'UObject', UGameInstance: 'UObject', UCheatManager: 'UObject', ULocalPlayer: 'UObject', UGameViewportClient: 'UObject',
  USubsystem: 'UObject', UGameInstanceSubsystem: 'USubsystem', UWorldSubsystem: 'USubsystem', UTickableWorldSubsystem: 'UWorldSubsystem',
  ULocalPlayerSubsystem: 'USubsystem', UEngineSubsystem: 'USubsystem',
  UAnimNotify: 'UObject', UAnimNotifyState: 'UObject',
  UBTNode: 'UObject', UBTAuxiliaryNode: 'UBTNode', UBTTaskNode: 'UBTNode', UBTService: 'UBTAuxiliaryNode', UBTDecorator: 'UBTAuxiliaryNode',
  UBTTask_BlackboardBase: 'UBTTaskNode', UBTService_BlackboardBase: 'UBTService', UBTDecorator_BlackboardBase: 'UBTDecorator',
  UInputModifier: 'UObject', UInputTrigger: 'UObject',
  UGameplayAbility: 'UObject', UAttributeSet: 'UObject', UAbilitySystemComponent: 'UActorComponent',
  UDataAsset: 'UObject', UPrimaryDataAsset: 'UDataAsset', USaveGame: 'UObject', UBlueprintFunctionLibrary: 'UObject',
};

const w = (s) => s.trim().split(/\s+/);

const VIRTUALS = {
  UObject: w(`PostInitProperties PostReinitProperties PostCDOContruct PostLoad PostLoadSubobjects BeginDestroy FinishDestroy IsReadyForFinishDestroy
    Serialize PreSave PostSaveRoot PreSaveRoot PostDuplicate PreDuplicate PostRename Rename PostEditChangeProperty PostEditChangeChainProperty PreEditChange
    PostEditUndo PreEditUndo CanEditChange GetLifetimeReplicatedProps GetWorld IsSupportedForNetworking IsNameStableForNetworking IsFullNameStableForNetworking
    GetFunctionCallspace CallRemoteFunction ProcessEvent PreNetReceive PostNetReceive PostRepNotifies GetAssetRegistryTags IsAsset GetPrimaryAssetId
    IsEditorOnly NeedsLoadForClient NeedsLoadForServer NeedsLoadForEditorGame ShutdownAfterError GetResourceSizeEx GetDesc IsPostLoadThreadSafe
    RegisterReplicationFragments IsDataValid ReplicateSubobjects`),
  AActor: w(`BeginPlay EndPlay Tick TickActor PreInitializeComponents PostInitializeComponents OnConstruction PostActorCreated PreRegisterAllComponents
    PostRegisterAllComponents PostUnregisterAllComponents RegisterAllComponents UnregisterAllComponents ReregisterAllComponents RerunConstructionScripts
    Destroyed NotifyHit NotifyActorBeginOverlap NotifyActorEndOverlap NotifyActorBeginCursorOver NotifyActorEndCursorOver NotifyActorOnClicked
    NotifyActorOnReleased NotifyActorOnInputTouchBegin NotifyActorOnInputTouchEnd NotifyActorOnInputTouchEnter NotifyActorOnInputTouchLeave
    TakeDamage InternalTakeRadialDamage InternalTakePointDamage ShouldTakeDamage Reset FellOutOfWorld OutsideWorldBounds LifeSpanExpired SetLifeSpan GetLifeSpan
    PostNetInit PostNetReceiveLocationAndRotation PostNetReceiveVelocity PostNetReceivePhysicState PostNetReceiveRole OnRep_Owner OnRep_Instigator
    OnRep_ReplicatedMovement OnRep_AttachmentReplication OnRep_ReplicateMovement SetOwner TornOff TearOff BecomeViewTarget EndViewTarget CalcCamera
    GetActorEyesViewPoint PreReplication PreReplicationForReplay IsNetRelevantFor IsReplayRelevantFor IsRelevancyOwnerFor GetNetPriority GetNetConnection
    GetNetOwner GetNetOwningPlayer HasNetOwner OnActorChannelOpen OnSerializeNewActor OnNetCleanup UseShortConnectTimeout EnableInput DisableInput
    SetActorHiddenInGame TeleportTo TeleportSucceeded GetVelocity ApplyWorldOffset DisplayDebug GatherCurrentMovement PostEditMove ShouldTickIfViewportsOnly
    SetReplicateMovement ForceNetRelevant GetSimpleCollisionCylinder GetComponentsBoundingCylinder CheckForErrors RegisterActorTickFunctions
    ClearCrossLevelReferences IsLevelBoundsRelevant IsSelectionParentOfAttachedActors MarkComponentsRenderStateDirty GetTargetLocation
    IsBasedOnActor IsAttachedTo K2_DestroyActor GetGameplayTasksComponent OnGameplayTaskStarted OnGameplayTaskEnded`),
  APawn: w(`SetupPlayerInputComponent CreatePlayerInputComponent DestroyPlayerInputComponent PossessedBy UnPossessed OnRep_PlayerState OnRep_Controller
    PawnClientRestart Restart NotifyControllerChanged GetMovementComponent GetPawnViewLocation GetBaseAimRotation GetViewRotation FaceRotation
    AddMovementInput ConsumeMovementInputVector AddControllerPitchInput AddControllerYawInput AddControllerRollInput DetachFromControllerPendingDestroy
    TurnOff SpawnDefaultController RecalculateBaseEyeHeight PawnStartFire GetNavAgentLocation SetPlayerDefaults UpdateNavigationRelevance InFreeCam
    IsLocallyControlled IsPlayerControlled IsBotControlled IsMoveInputIgnored GetDefaultHalfHeight OnPlayerStateChanged ReceivePossessed ReceiveUnpossessed
    GetPawnPhysicsVolume GetLastMovementInputVector`),
  ADefaultPawn: w('MoveForward MoveRight MoveUp_World TurnAtRate LookUpAtRate UpdateNavigationRelevance'),
  ACharacter: w(`Jump StopJumping CanJumpInternal CanJumpInternal_Implementation Landed OnLanded OnJumped OnJumped_Implementation OnMovementModeChanged
    Falling OnWalkingOffLedge OnWalkingOffLedge_Implementation LaunchCharacter CheckJumpInput ClearJumpInput ResetJumpState NotifyJumpApex MoveBlockedBy
    Crouch UnCrouch OnStartCrouch OnEndCrouch CanCrouch ApplyDamageMomentum BaseChange SetBase OnRep_ReplicatedBasedMovement OnRep_IsCrouched
    PlayAnimMontage StopAnimMontage OnUpdateSimulatedPosition ShouldNotifyLanded CacheInitialMeshOffset GetJumpMaxHoldTime IsJumpProvidingForce
    OnCharacterStuckInGeometry GetAnimRootMotionTranslationScale OnRep_RootMotion`),
  AController: w(`OnPossess OnUnPossess Possess UnPossess SetPawn AttachToPawn DetachFromPawn GetPlayerViewPoint InitPlayerState OnRep_Pawn OnRep_PlayerState
    ChangeState BeginInactiveState EndInactiveState GameHasEnded FailedToSpawnPawn CleanupPlayerState StopMovement SetControlRotation
    SetInitialLocationAndRotation SetIgnoreMoveInput ResetIgnoreMoveInput IsMoveInputIgnored SetIgnoreLookInput ResetIgnoreLookInput IsLookInputIgnored
    ResetIgnoreInputFlags CurrentLevelUnloaded GetViewTarget GetDesiredRotation ShouldPostponePathUpdates UpdateNavigationComponents
    AddPawnTickDependency RemovePawnTickDependency PawnPendingDestroy LineOfSightTo InstigatedAnyDamage`),
  APlayerController: w(`SetupInputComponent PlayerTick AcknowledgePossession ReceivedPlayer PostProcessInput PreProcessInput ProcessPlayerInput BuildInputStack
    UpdateRotation BeginPlayingState EndPlayingState BeginSpectatingState EndSpectatingState InputKey InputTouch InputMotion InputAxis AddCheats EnableCheats
    SpawnDefaultHUD SpawnPlayerCameraManager GetSeamlessTravelActorList SetupInactiveStateInputComponent UpdateStateInputComponents PawnLeavingGame
    SetCinematicMode UpdateCameraManager GetAudioListenerPosition SetViewTarget AutoManageActiveCameraTarget NotifyLoadedWorld PreClientTravel
    SeamlessTravelTo SeamlessTravelFrom PostSeamlessTravel StartFire AddPitchInput AddYawInput AddRollInput SetPause CanRestartPlayer RestartLevel
    FlushPressedKeys UpdatePing SendClientAdjustment SetName ConsoleKey ShouldShowMouseCursor GetMouseCursor CreateTouchInterface ActivateTouchInterface
    SetVirtualJoystickVisibility OnNetCleanup SpawnSpectatorPawn DestroySpectatorPawn GetFocalLocation SetSpectatorPawn`),
  AAIController: w(`OnMoveCompleted RunBehaviorTree UseBlackboard GetFocalPointOnActor UpdateControlRotation SetFocalPoint SetFocus ClearFocus
    FindPathForMoveRequest MoveTo MoveToActor MoveToLocation ActorsPerceptionUpdated GetGenericTeamId SetGenericTeamId GetTeamAttitudeTowards`),
  AGameModeBase: w(`InitGame InitGameState StartPlay PreLogin Login PostLogin Logout HandleStartingNewPlayer HandleStartingNewPlayer_Implementation RestartPlayer
    RestartPlayerAtPlayerStart RestartPlayerAtTransform ChoosePlayerStart ChoosePlayerStart_Implementation FindPlayerStart FindPlayerStart_Implementation
    SpawnDefaultPawnFor_Implementation SpawnDefaultPawnAtTransform_Implementation GetDefaultPawnClassForController GetDefaultPawnClassForController_Implementation
    InitNewPlayer GenericPlayerInitialization FinishRestartPlayer FailedToRestartPlayer PlayerCanRestart_Implementation ShouldSpawnAtStartSpot SetPlayerDefaults
    InitStartSpot_Implementation SwapPlayerControllers HandleSeamlessTravelPlayer PostSeamlessTravel GetSeamlessTravelActorList StartToLeaveMap ProcessServerTravel
    AllowCheats SpawnPlayerController InitSeamlessTravelPlayer CanSpectate_Implementation MustSpectate_Implementation ShouldReset_Implementation ResetLevel
    ReturnToMainMenuHost GameWelcomePlayer ChangeName UpdateGameplayMuteList GetGameSessionClass ShouldStartInCinematicMode IsHandlingReplays OnPostLogin`),
  AGameMode: w(`StartMatch EndMatch RestartGame AbortMatch HandleMatchIsWaitingToStart HandleMatchHasStarted HandleMatchHasEnded HandleLeavingMap HandleMatchAborted
    ReadyToStartMatch_Implementation ReadyToEndMatch_Implementation OnMatchStateSet SetMatchState HandleDisconnect AddInactivePlayer FindInactivePlayer
    OverridePlayerState PlayerSwitchedToSpectatorOnly RemovePlayerControllerFromPlayerCount`),
  AGameStateBase: w(`HandleBeginPlay AddPlayerState RemovePlayerState OnRep_GameModeClass OnRep_SpectatorClass OnRep_ReplicatedHasBegunPlay ReceivedGameModeClass
    ReceivedSpectatorClass GetServerWorldTimeSeconds HasBegunPlay HasMatchStarted HasMatchEnded GetPlayerStartTime GetPlayerRespawnDelay
    SeamlessTravelTransitionCheckpoint UpdateServerTimeSeconds`),
  AGameState: w('OnRep_MatchState HandleMatchIsWaitingToStart HandleMatchHasStarted HandleMatchHasEnded HandleLeavingMap DefaultTimer OnRep_ElapsedTime'),
  APlayerState: w(`CopyProperties OverrideWith ClientInitialize OnRep_Score OnRep_PlayerName OnRep_bIsInactive OnRep_PlayerId OnRep_UniqueId SeamlessTravelTo
    SetPlayerName GetPlayerNameCustom OnDeactivated OnReactivated RegisterPlayerWithSession UnregisterPlayerWithSession Duplicate
    ShouldBroadCastWelcomeMessage HandleWelcomeMessage UpdatePing RecalculateAvgPing`),
  AHUD: w(`DrawHUD ShowHUD ShowDebug NotifyHitBoxClick NotifyHitBoxRelease NotifyHitBoxBeginCursorOver NotifyHitBoxEndCursorOver PostRender DrawActorOverlays
    ShouldDisplayDebug NextDebugTarget PreviousDebugTarget`),
  APlayerCameraManager: w('UpdateCamera UpdateViewTarget UpdateViewTargetInternal SetViewTarget ProcessViewRotation InitializeFor ApplyCameraModifiers LimitViewPitch LimitViewYaw LimitViewRoll'),
  UActorComponent: w(`BeginPlay EndPlay TickComponent AsyncPhysicsTickComponent InitializeComponent UninitializeComponent OnRegister OnUnregister Activate Deactivate
    SetActive ToggleActive SetAutoActivate OnComponentCreated OnComponentDestroyed DestroyComponent CreateRenderState_Concurrent DestroyRenderState_Concurrent
    SendRenderTransform_Concurrent SendRenderDynamicData_Concurrent OnCreatePhysicsState OnDestroyPhysicsState ShouldCreatePhysicsState
    RegisterComponentTickFunctions ReadyForReplication PreReplication OnRep_IsActive ApplyWorldOffset SetComponentTickEnabled
    IsReadyForOwnerToAutoDestroy GetComponentInstanceData InvalidateLightingCacheDetailed OnActorEnableCollisionChanged CheckForErrors
    UpdateComponentToWorld RequiresGameThreadEndOfFrameUpdates OnEndOfFrameUpdateDuringTick AddTickPrerequisiteActor AddTickPrerequisiteComponent`),
  USceneComponent: w(`OnUpdateTransform OnAttachmentChanged OnChildAttached OnChildDetached OnVisibilityChanged OnHiddenInGameChanged CalcBounds GetSocketTransform
    GetSocketLocation GetSocketRotation GetSocketQuaternion DoesSocketExist HasAnySockets QuerySupportedSockets SetVisibility SetHiddenInGame ToggleVisibility
    UpdateBounds MoveComponentImpl CanAttachAsChild GetComponentVelocity IsVisible UpdateOverlapsImpl UpdatePhysicsVolume PropagateLightingScenarioChange
    DetachFromComponent OnRep_Transform OnRep_Visibility OnRep_AttachParent OnRep_AttachChildren OnRep_AttachSocketName GetCollisionShape GetCollisionEnabled
    GetCollisionResponseToChannel GetCollisionObjectType ShouldCollideWhenPlacing`),
  UPrimitiveComponent: w(`CreateSceneProxy GetBodySetup GetMaterial SetMaterial SetMaterialByName GetNumMaterials GetUsedMaterials OnComponentCollisionSettingsChanged
    AddImpulse AddImpulseAtLocation AddForce AddForceAtLocation AddRadialForce AddRadialImpulse AddTorqueInRadians SetSimulatePhysics SetEnableGravity
    LineTraceComponent SweepComponent OverlapComponent ComponentOverlapMultiImpl IsSimulatingPhysics SetCollisionEnabled SetCollisionProfileName
    SetCollisionObjectType SetCollisionResponseToChannel SetCollisionResponseToAllChannels SetNotifyRigidBodyCollision OnActorEnableCollisionChanged
    CanCharacterStepUp ShouldRenderSelected GetBodyInstance WakeRigidBody PutRigidBodyToSleep SetPhysicsLinearVelocity SetPhysicsAngularVelocityInRadians
    SetAllPhysicsLinearVelocity DispatchBlockingHit GetPhysicsLinearVelocity`),
  UMovementComponent: w(`GetMaxSpeed GetGravityZ StopMovementImmediately UpdateComponentVelocity InitCollisionParams HandleImpact SlideAlongSurface TwoWallAdjust
    OnTeleported SetUpdatedComponent ShouldSkipUpdate ResolvePenetrationImpl SafeMoveUpdatedComponent IsExceedingMaxSpeed SetPlaneConstraintEnabled
    ConstrainDirectionToPlane ConstrainLocationToPlane ConstrainNormalToPlane SnapUpdatedComponentToPlane ComputeSlideVector UpdateTickRegistration`),
  UNavMovementComponent: w(`RequestDirectMove RequestPathMove CanStartPathFollowing CanStopPathFollowing GetPathFollowingBrakingDistance StopActiveMovement
    IsCrouching IsFalling IsMovingOnGround IsSwimming IsFlying`),
  UPawnMovementComponent: w('AddInputVector NotifyBumpedPawn OnTeleported IsMoveInputIgnored'),
  UCharacterMovementComponent: w(`OnMovementModeChanged OnMovementUpdated UpdateCharacterStateBeforeMovement UpdateCharacterStateAfterMovement PhysCustom PhysWalking
    PhysFalling PhysFlying PhysSwimming PhysNavWalking GetMaxAcceleration GetMaxBrakingDeceleration CalcVelocity DoJump CanAttemptJump StartNewPhysics
    ProcessLanded PerformMovement SimulateMovement UpdateFromCompressedFlags GetPredictionData_Client GetPredictionData_Server MoveAutonomous
    ApplyVelocityBraking ApplyAccumulatedForces CanCrouchInCurrentState Crouch UnCrouch ScaleInputAcceleration ConstrainInputAcceleration NewFallVelocity
    SetMovementMode SetDefaultMovementMode StartFalling SetPostLandedPhysics HandleWalkingOffLedge CanWalkOffLedges CheckFall FindFloor IsWalkable
    ComputeFloorDist MoveAlongFloor MaintainHorizontalGroundVelocity AdjustFloorHeight OnClientCorrectionReceived ClientAdjustPosition_Implementation
    ServerMove_Implementation CallServerMove ReplicateMoveToServer SmoothClientPosition SmoothCorrection ApplyRootMotionToVelocity GetMinAnalogSpeed
    AllocateCharacterMoveDataContainer ControlledCharacterMove OnRootMotionSourceBeingApplied PhysicsRotation ComputeOrientToMovementRotation
    GetDeltaRotation ShouldRemainVertical ApplyImpactPhysicsForces JumpOff GetImpartedMovementBaseVelocity UpdateBasedMovement SaveBaseLocation`),
  UProjectileMovementComponent: w('HandleBlockingHit HandleDeflection HandleSliding ComputeVelocity ComputeAcceleration ComputeBounceResult ComputeMoveDelta LimitVelocity StopSimulating ShouldApplyGravity'),
  UWidget: w(`RebuildWidget SynchronizeProperties ReleaseSlateResources OnWidgetRebuilt OnBindingChanged SetIsEnabled SetVisibility GetPaletteCategory
    ValidateCompiledDefaults OnCreationFromPalette GetAccessibleWidgetClass RemoveFromParent OnDesignerChanged OnSelectedByDesigner OnDeselectedByDesigner`),
  UUserWidget: w(`NativeConstruct NativePreConstruct NativeDestruct NativeOnInitialized NativeTick NativePaint NativeOnKeyDown NativeOnKeyUp NativeOnKeyChar
    NativeOnPreviewKeyDown NativeOnAnalogValueChanged NativeOnMouseButtonDown NativeOnPreviewMouseButtonDown NativeOnMouseButtonUp NativeOnMouseMove
    NativeOnMouseEnter NativeOnMouseLeave NativeOnMouseWheel NativeOnMouseButtonDoubleClick NativeOnDragDetected NativeOnDragEnter NativeOnDragLeave
    NativeOnDragOver NativeOnDrop NativeOnDragCancelled NativeOnTouchGesture NativeOnTouchStarted NativeOnTouchMoved NativeOnTouchEnded
    NativeOnMotionDetected NativeOnTouchForceChanged NativeOnCursorQuery NativeOnNavigation NativeOnMouseCaptureLost NativeOnFocusReceived
    NativeOnFocusLost NativeOnFocusChanging NativeOnAddedToFocusPath NativeOnRemovedFromFocusPath NativeSupportsKeyboardFocus NativeIsInteractable
    NativeSupportsCustomNavigation NativeOnCustomNavigation NativeOnListItemObjectSet NativeOnItemSelectionChanged NativeOnEntryReleased
    NativeOnItemExpansionChanged Initialize InitializeNativeClassData OnAnimationStartedPlaying OnAnimationFinishedPlaying OnAnimationStarted_Implementation
    OnAnimationFinished_Implementation OnLevelRemovedFromWorld AddToScreen NativeOnActivated NativeOnDeactivated NativeGetDesiredFocusTarget
    NativeOnHandleBackAction GetDesiredInputConfig`),
  UAnimInstance: w(`NativeInitializeAnimation NativeUpdateAnimation NativeThreadSafeUpdateAnimation NativePostEvaluateAnimation NativeUninitializeAnimation
    NativeBeginPlay CreateAnimInstanceProxy DestroyAnimInstanceProxy OnMontageInstanceStopped ApplyAnimOverridesToCDO PreUpdateAnimation HandleNotify`),
  UGameInstance: w(`Init Shutdown OnStart StartGameInstance LoadComplete ReturnToMainMenu AddLocalPlayer RemoveLocalPlayer OverrideGameModeClass OnWorldChanged
    HandleNetworkError HandleTravelError CreateGameModeForURL StartPlayInEditorGameInstance InitializeStandalone ReceiveInit ReceiveShutdown`),
  UCheatManager: w('InitCheatManager'),
  UGameViewportClient: w('Init Tick Draw InputKey InputAxis PostRender LostFocus ReceivedFocus Activated Deactivated UpdateActiveSplitscreenType LayoutPlayers'),
  USubsystem: w('Initialize Deinitialize ShouldCreateSubsystem'),
  UWorldSubsystem: w('PostInitialize OnWorldBeginPlay UpdateStreamingState DoesSupportWorldType OnWorldComponentsUpdated PreDeinitialize'),
  UTickableWorldSubsystem: w('Tick GetStatId GetTickableTickType IsAllowedToTick IsTickable IsTickableWhenPaused IsTickableInEditor GetTickableGameObjectWorld'),
  ULocalPlayerSubsystem: w('PlayerControllerChanged'),
  UAnimNotify: w('Notify GetNotifyName GetNotifyName_Implementation BranchingPointNotify GetEditorColor'),
  UAnimNotifyState: w('NotifyBegin NotifyTick NotifyEnd GetNotifyName GetNotifyName_Implementation BranchingPointNotifyBegin BranchingPointNotifyTick BranchingPointNotifyEnd'),
  UBTNode: w(`GetStaticDescription InitializeFromAsset GetInstanceMemorySize InitializeMemory CleanupMemory DescribeRuntimeValues OnInstanceCreated
    OnInstanceDestroyed SetOwner GetNodeIconName OnGameplayTaskActivated OnGameplayTaskDeactivated`),
  UBTAuxiliaryNode: w('OnBecomeRelevant OnCeaseRelevant TickNode'),
  UBTTaskNode: w('ExecuteTask AbortTask TickTask OnTaskFinished OnMessage'),
  UBTService: w('OnSearchStart ScheduleNextTick'),
  UBTDecorator: w('CalculateRawConditionValue OnNodeActivation OnNodeDeactivation OnNodeProcessed'),
  UInputModifier: w('ModifyRaw ModifyRaw_Implementation GetVisualizationColor GetVisualizationColor_Implementation'),
  UInputTrigger: w('UpdateState UpdateState_Implementation GetTriggerType GetTriggerType_Implementation GetSupportedTriggerEvents'),
  UGameplayAbility: w(`ActivateAbility EndAbility CancelAbility CanActivateAbility CommitAbility CommitExecute InputPressed InputReleased OnGiveAbility OnAvatarSet
    OnRemoveAbility PreActivate CheckCost CheckCooldown ApplyCost ApplyCooldown ShouldAbilityRespondToEvent DoesAbilitySatisfyTagRequirements
    GetCooldownTags GetCostGameplayEffect GetCooldownGameplayEffect`),
  UAttributeSet: w('PreAttributeChange PostAttributeChange PreAttributeBaseChange PostAttributeBaseChange PreGameplayEffectExecute PostGameplayEffectExecute'),
  UAbilitySystemComponent: w('InitAbilityActorInfo OnGiveAbility OnRemoveAbility AbilityLocalInputPressed AbilityLocalInputReleased NotifyAbilityActivated NotifyAbilityEnded NotifyAbilityFailed'),
  // base classes and interfaces that are not UObjects
  FTickableGameObject: w('Tick IsTickable GetStatId GetTickableTickType IsTickableWhenPaused IsTickableInEditor GetTickableGameObjectWorld IsAllowedToTick'),
  FGCObject: w('AddReferencedObjects GetReferencerName'),
  IAbilitySystemInterface: w('GetAbilitySystemComponent'),
  IGenericTeamAgentInterface: w('GetGenericTeamId SetGenericTeamId GetTeamAttitudeTowards'),
  IGameplayTagAssetInterface: w('GetOwnedGameplayTags HasMatchingGameplayTag HasAllMatchingGameplayTags HasAnyMatchingGameplayTags'),
  IUserObjectListEntry: w('NativeOnListItemObjectSet'),
  IUserListEntry: w('NativeOnItemSelectionChanged NativeOnEntryReleased NativeOnItemExpansionChanged'),
  IModuleInterface: w('StartupModule ShutdownModule IsGameModule SupportsDynamicReloading PreUnloadCallback PostLoadCallback'),
  FDefaultGameModuleImpl: w('StartupModule ShutdownModule IsGameModule'),
};
for (const k of Object.keys(VIRTUALS)) VIRTUALS[k] = new Set(VIRTUALS[k]);

// An engine class this table does not know: place it by Unreal's naming conventions.
function guessParent(name) {
  if (!name || name.length < 2) return null;
  const c = name[0], up = name[1] >= 'A' && name[1] <= 'Z';
  if (!up) return null;
  if (c === 'A') {
    if (/Character$/.test(name)) return 'ACharacter';
    if (/PlayerController$/.test(name)) return 'APlayerController';
    if (/AIController$/.test(name)) return 'AAIController';
    if (/Controller$/.test(name)) return 'AController';
    if (/GameMode$/.test(name)) return 'AGameMode';
    if (/GameModeBase$/.test(name)) return 'AGameModeBase';
    if (/GameState$/.test(name)) return 'AGameState';
    if (/GameStateBase$/.test(name)) return 'AGameStateBase';
    if (/PlayerState$/.test(name)) return 'APlayerState';
    if (/HUD$/.test(name)) return 'AHUD';
    if (/Pawn$/.test(name)) return 'APawn';
    return 'AActor';
  }
  if (c === 'U') {
    if (/MovementComponent$/.test(name)) return 'UPawnMovementComponent';
    if (/Component$/.test(name)) return 'UPrimitiveComponent';
    if (/(UserWidget|ActivatableWidget|Widget)$/.test(name)) return 'UUserWidget';
    if (/AnimInstance$/.test(name)) return 'UAnimInstance';
    if (/GameInstance$/.test(name)) return 'UGameInstance';
    if (/Subsystem$/.test(name)) return 'UTickableWorldSubsystem';
    if (/GameplayAbility$/.test(name)) return 'UGameplayAbility';
    if (/AttributeSet$/.test(name)) return 'UAttributeSet';
    return 'UObject';
  }
  return null;
}

// Is `name` a virtual function of the engine class `base` or of one of its engine ancestors?
function declaredIn(base, name) {
  const seen = new Set();
  let c = base;
  while (c && !seen.has(c)) {
    seen.add(c);
    const set = VIRTUALS[c];
    if (set && set.has(name)) return c;
    c = PARENT[c] || (VIRTUALS[c] ? null : guessParent(c));
  }
  return null;
}

// engineBases: the base classes of a project class that are not part of the project.
// Returns the engine class that declares the virtual function, or null.
function engineVirtualOwner(engineBases, name) {
  for (const b of engineBases || []) {
    const hit = declaredIn(b, name);
    if (hit) return hit;
  }
  return null;
}

module.exports = { engineVirtualOwner };
