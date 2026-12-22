import Foundation
import React
import StoreKit

/// Voluntary tips ("Apoiar o Peguei") with StoreKit 2.
///
/// Three consumables, bought as many times as the user wants. Nothing is
/// unlocked and no supporter state is stored: a verified transaction is
/// finished right away, and the only trace is an analytics event with the
/// product id (no transaction id, no Apple ID, no payment data).
///
/// Errors reach JS as short codes (`rede`, `indisponivel`,
/// `pagamento_bloqueado`, ...), never as raw messages.
@objc(PegueiTipJar)
final class PegueiTipJar: NSObject {
    /// Same ids as App Store Connect, ios/Peguei/Peguei.storekit and src/features/support/tipJar.ts.
    static let productIds: Set<String> = ["apoio_isca", "apoio_fisgada", "apoio_trofeu"]

    private static let cache = ProductCache()
    /// Transactions already handled. Transaction.updates also replays
    /// unfinished ones at start, so the same tip can reach handle() twice.
    private static let handled = HandledTransactions()
    private static let listenerLock = NSLock()
    private static var updatesTask: Task<Void, Never>?

    @objc static func requiresMainQueueSetup() -> Bool {
        return false
    }

    @objc(canMakePayments:rejecter:)
    func canMakePayments(_ resolve: @escaping RCTPromiseResolveBlock, rejecter reject: @escaping RCTPromiseRejectBlock) {
        resolve(AppStore.canMakePayments)
    }

    @objc(getProducts:resolver:rejecter:)
    func getProducts(
        _ productIds: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        let ids = productIds.filter { PegueiTipJar.productIds.contains($0) }
        Task {
            do {
                let products = try await Product.products(for: ids)
                await PegueiTipJar.cache.store(products)
                resolve(products.map { product in
                    [
                        "id": product.id,
                        "displayName": product.displayName,
                        "description": product.description,
                        "displayPrice": product.displayPrice,
                    ]
                })
            } catch {
                reject(PegueiTipJar.code(for: error), "products", nil)
            }
        }
    }

    @objc(purchase:resolver:rejecter:)
    func purchase(
        _ productId: String,
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard PegueiTipJar.productIds.contains(productId) else {
            reject("indisponivel", "purchase", nil)
            return
        }
        guard AppStore.canMakePayments else {
            reject("pagamento_bloqueado", "purchase", nil)
            return
        }
        Task {
            do {
                guard let product = try await PegueiTipJar.cache.product(for: productId) else {
                    reject("indisponivel", "purchase", nil)
                    return
                }
                switch try await product.purchase() {
                case .success(let verification):
                    switch verification {
                    case .verified(let transaction):
                        _ = await PegueiTipJar.handled.insert(transaction.id)
                        await transaction.finish()
                        resolve(["status": "success"])
                    case .unverified(let transaction, _):
                        // Nothing is granted for a tip, so finishing only clears the queue.
                        await transaction.finish()
                        reject("nao_verificada", "purchase", nil)
                    }
                case .userCancelled:
                    resolve(["status": "cancelled"])
                case .pending:
                    resolve(["status": "pending"])
                @unknown default:
                    reject("desconhecido", "purchase", nil)
                }
            } catch StoreKitError.userCancelled {
                resolve(["status": "cancelled"])
            } catch {
                reject(PegueiTipJar.code(for: error), "purchase", nil)
            }
        }
    }

    /// Called once at app start (App.tsx). Finishes transactions that were
    /// approved outside a purchase() call: "Ask to Buy" approved later, a
    /// purchase interrupted by the app closing, or one made on another device.
    @objc func startTransactionListener() {
        PegueiTipJar.listenerLock.lock()
        defer { PegueiTipJar.listenerLock.unlock() }
        guard PegueiTipJar.updatesTask == nil else { return }
        // Updates first and on its own task, so a long unfinished list never delays it.
        PegueiTipJar.updatesTask = Task.detached(priority: .utility) {
            for await result in Transaction.updates {
                await PegueiTipJar.handle(result)
            }
        }
        Task.detached(priority: .utility) {
            for await result in Transaction.unfinished {
                await PegueiTipJar.handle(result)
            }
        }
    }

    private static func handle(_ result: VerificationResult<Transaction>) async {
        let transaction: Transaction
        switch result {
        case .verified(let verified): transaction = verified
        case .unverified(let unverified, _): transaction = unverified
        }
        // Only tips: never finish a transaction of some other product.
        guard productIds.contains(transaction.productID) else { return }
        guard await handled.insert(transaction.id) else { return }
        await transaction.finish()
        guard case .verified = result, transaction.revocationDate == nil else { return }
        // Finished outside the purchase sheet: approved later (Ask to Buy) or
        // interrupted (app closed during the purchase).
        PegueiAnalytics.track("apoio_concluido", props: [
            "produto": transaction.productID,
            "plataforma": "ios",
            "concluido_depois": true,
        ])
    }

    static func code(for error: Error) -> String {
        if let storeError = error as? StoreKitError {
            switch storeError {
            case .networkError: return "rede"
            case .userCancelled: return "cancelado"
            case .notAvailableInStorefront: return "indisponivel"
            case .notEntitled: return "pagamento_bloqueado"
            default: return "loja"
            }
        }
        if let purchaseError = error as? Product.PurchaseError {
            switch purchaseError {
            case .purchaseNotAllowed: return "pagamento_bloqueado"
            case .productUnavailable: return "indisponivel"
            default: return "compra"
            }
        }
        if (error as NSError).domain == NSURLErrorDomain { return "rede" }
        return "desconhecido"
    }
}

/// Products already fetched, so a purchase does not wait on the network twice.
private actor ProductCache {
    private var products: [String: Product] = [:]

    func store(_ list: [Product]) {
        for product in list { products[product.id] = product }
    }

    func product(for id: String) async throws -> Product? {
        if let product = products[id] { return product }
        let fetched = try await Product.products(for: [id])
        store(fetched)
        return fetched.first
    }
}

/// Ids of tip transactions already finished or counted in this run.
private actor HandledTransactions {
    private var ids = Set<UInt64>()

    /// True the first time an id is seen.
    func insert(_ id: UInt64) -> Bool {
        ids.insert(id).inserted
    }
}
