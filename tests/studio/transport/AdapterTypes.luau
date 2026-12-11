--!strict

export type Wire = {
	Send: (Player?, number) -> (),
	Listen: ((Player?, number) -> ()) -> (),
}
export type MixedPayload = {sequence: number, label: string, active: boolean, position: Vector3, data: buffer}
export type Context = {
	name: string,
	useUnreliable: boolean?,
	mixed: boolean?,
	adapterName: string,
	endpointName: string,
	provider: (string) -> any,
	load: (ModuleScript) -> any,
	mixedPayload: (number) -> MixedPayload,
	readMixed: (unknown) -> number?,
	readSequence: (unknown, boolean?) -> number?,
	makeValue: (number) -> number | MixedPayload,
	onServer: ((Player?, number) -> ()) -> (Player, unknown) -> (),
	onClient: ((Player?, number) -> ()) -> (unknown) -> (),
	remoteWire: (any) -> Wire,
}
return {}
