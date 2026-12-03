enum PayState {
    case idle, paying, done
}

class Payment {
    var state: PayState = .idle
    func transition(_ event: String) {
        switch state {
        case .idle:
            state = .paying
        case .paying:
            state = .done
        case .done:
            state = .paying
        }
    }
}
