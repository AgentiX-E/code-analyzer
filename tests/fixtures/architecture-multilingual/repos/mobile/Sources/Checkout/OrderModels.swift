import Foundation

/// Swift order models mirroring the shared order contract.
public enum OrderModels {
    public struct OrderLine: Codable, Sendable {
        public let sku: String
        public let quantity: Int
    }

    public struct Order: Codable, Sendable {
        public let orderId: String
        public let customerId: String
        public let lines: [OrderLine]
    }
}
