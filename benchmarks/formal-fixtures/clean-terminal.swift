class Flow {
    var state: PayState = .idle
    func step(_ event: String) {
        switch state {
        case .idle:
            state = .paying
        case .paying:
            state = .done
        case .done:
            state = .done
        }
    }
}
