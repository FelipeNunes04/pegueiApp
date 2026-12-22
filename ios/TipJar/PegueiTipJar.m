#import <React/RCTBridgeModule.h>

// Voluntary tips with StoreKit 2 (see PegueiTipJar.swift). Consumables only:
// nothing is unlocked and no supporter state is kept.
@interface RCT_EXTERN_MODULE(PegueiTipJar, NSObject)

RCT_EXTERN_METHOD(canMakePayments:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getProducts:(NSArray<NSString *> *)productIds
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(purchase:(NSString *)productId
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(startTransactionListener)

@end
