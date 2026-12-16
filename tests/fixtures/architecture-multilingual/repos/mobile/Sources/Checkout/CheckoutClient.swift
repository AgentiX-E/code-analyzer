import Foundation

/// Swift checkout client for the atlas mobile app.
public struct CheckoutClient {
    public let baseURL: URL

    public init(baseURL: URL) {
        self.baseURL = baseURL
    }

    public func fetchOrder(id: String) async throws -> OrderModels.Order {
        let url = baseURL.appending(path: "orders/\(id)")
        let (data, _) = try await URLSession.shared.data(from: url)
        return try JSONDecoder().decode(OrderModels.Order.self, from: data)
    }
}
